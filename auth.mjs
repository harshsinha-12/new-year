import * as oidc from 'openid-client';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { createHash, createHmac, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const digest = value => createHash('sha256').update(value).digest();
const bounded = (value, max) => typeof value === 'string' && Buffer.byteLength(value) <= max;

export const isLoopback = url => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);

export async function createOwnerAuth({ creatorOrigin, authMode = 'password', username, password, issuer, clientId, clientSecret, ownerSubjects, authSecret, now = Date.now }) {
  if (!['password', 'oidc'].includes(authMode)) throw new Error('CREATOR_AUTH_MODE must be password or oidc');
  if (!bounded(authSecret, 4096) || authSecret.length < 32) throw new Error('AUTH_SECRET must be 32 to 4096 characters');
  let insecure = false;
  let passwordKey;
  let verifyPassword;
  let credentialVersion;
  if (authMode === 'password') {
    if (!bounded(username, 128) || !username.trim() || username !== username.trim() || /[\p{Cc}]/u.test(username)) throw new Error('CREATOR_USERNAME must be a nonempty username up to 128 bytes without surrounding whitespace or controls');
    if (!bounded(password, 1024) || password.length < 16 || !password.trim()) throw new Error('CREATOR_PASSWORD must be at least 16 characters and at most 1024 bytes');
    if (password === authSecret) throw new Error('AUTH_SECRET must differ from CREATOR_PASSWORD');
    // Derive once per instance. Verification uses the same standard memory-hard KDF,
    // including for a wrong username, and compares fixed-length buffers.
    const salt = createHmac('sha256', authSecret).update(`wish:password:${creatorOrigin}`).digest();
    passwordKey = await scrypt(password, salt, 64);
    credentialVersion = createHmac('sha256', authSecret).update(username).update('\0').update(passwordKey).digest('base64url');
    password = undefined;
    verifyPassword = async candidate => timingSafeEqual(passwordKey, await scrypt(candidate, salt, 64));
  } else {
    if (!issuer || !clientId || !clientSecret || !Array.isArray(ownerSubjects) || !ownerSubjects.length || ownerSubjects.some(subject => typeof subject !== 'string' || !subject.trim())) {
      throw new Error('OIDC mode requires OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and OIDC_OWNER_SUBJECTS (JSON array of verified provider subject IDs)');
    }
    insecure = new URL(issuer).protocol === 'http:' && isLoopback(issuer) && isLoopback(creatorOrigin) && process.env.NODE_ENV !== 'production';
    if (new URL(issuer).protocol !== 'https:' && !insecure) throw new Error('OIDC_ISSUER must use HTTPS (loopback mock allowed only outside production)');
  }
  const secure = creatorOrigin.startsWith('https:');
  const cookieName = purpose => `${secure ? '__Host-' : ''}wish_${purpose}`;
  const key = createHash('sha256').update(authSecret).digest();
  const callback = `${creatorOrigin}/auth/callback`;
  let discovery;
  async function configuration() {
    if (!discovery) {
      discovery = oidc.discovery(new URL(issuer), clientId, clientSecret, undefined, {
        timeout: 10,
        execute: [oidc.enableNonRepudiationChecks, ...(insecure ? [oidc.allowInsecureRequests] : [])],
      }).catch(error => { discovery = undefined; throw error; });
    }
    return discovery;
  }
  const cookie = (purpose, value, seconds) => `${cookieName(purpose)}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  async function seal(purpose, data, seconds) {
    const time = Math.floor(now() / 1000);
    return new EncryptJWT(data).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).setIssuer(creatorOrigin).setAudience(`wish:${purpose}`).setIssuedAt(time).setExpirationTime(time + seconds).encrypt(key);
  }
  async function unseal(request, purpose) {
    if ((request.headers.get('cookie')?.length || 0) > 8192) return null;
    const value = request.headers.get('cookie')?.split(/;\s*/).find(item => item.startsWith(`${cookieName(purpose)}=`))?.split('=').slice(1).join('=');
    if (!value || value.length > 4096) return null;
    try {
      const { payload } = await jwtDecrypt(value, key, { issuer: creatorOrigin, audience: `wish:${purpose}`, keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'], currentDate: new Date(now()), requiredClaims: ['iat', 'exp'] });
      return payload;
    } catch { return null; }
  }
  // A fixed-size per-instance budget bounds KDF work without trusting client IP
  // headers or storing sessions. Distributed deployments should also rate-limit
  // POST /auth/login at the edge; this budget resets on a cold start.
  let attempts = [];
  let active = 0;
  return {
    mode: authMode,
    async login(candidateUsername, candidatePassword) {
      if (authMode !== 'password') return { status: 404 };
      attempts = attempts.filter(time => time > now() - 60000);
      if (attempts.length >= 10 || active >= 2) return { status: 429, retryAfter: 60 };
      attempts.push(now());
      if (!bounded(candidateUsername, 128) || !bounded(candidatePassword, 1024)) return { status: 401 };
      active++;
      try {
        const passwordMatches = await verifyPassword(candidatePassword);
        const usernameMatches = timingSafeEqual(digest(candidateUsername), digest(username));
        if (!passwordMatches || !usernameMatches) return { status: 401 };
        return { status: 303, cookie: cookie('session', await seal('session', { sub: username, mode: 'password', credentialVersion }, 28800), 28800) };
      } finally { active--; }
    },
    async start() {
      const config = await configuration();
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const location = oidc.buildAuthorizationUrl(config, { redirect_uri: callback, scope: 'openid email', response_mode: 'query', code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256', state, nonce });
      return { location: location.href, cookie: cookie('transaction', await seal('transaction', { verifier, state, nonce }, 600), 600) };
    },
    async finish(request) {
      const transaction = await unseal(request, 'transaction');
      if (!transaction || !transaction.verifier || !transaction.state || !transaction.nonce) throw new Error('Sign-in expired. Please start again.');
      const url = new URL(request.url);
      // The callback is fixed to configured origin, never a Host/forwarded header.
      const callbackURL = new URL(callback);
      callbackURL.search = url.search;
      const tokens = await oidc.authorizationCodeGrant(await configuration(), callbackURL, { pkceCodeVerifier: transaction.verifier, expectedState: transaction.state, expectedNonce: transaction.nonce, idTokenExpected: true });
      const claims = tokens.claims();
      if (!claims || claims.iss !== issuer || claims.email_verified !== true || !ownerSubjects.includes(claims.sub)) throw new Error('This verified account is not an allowed studio owner.');
      return cookie('session', await seal('session', { sub: claims.sub, provider: claims.iss, verified: true }, 28800), 28800);
    },
    async authenticated(request) {
      const session = await unseal(request, 'session');
      if (authMode === 'password') return Boolean(session?.mode === 'password' && session.sub === username && session.credentialVersion === credentialVersion);
      return Boolean(session?.verified === true && session.provider === issuer && ownerSubjects.includes(session.sub));
    },
    clearTransaction: () => cookie('transaction', '', 0),
    logout: () => cookie('session', '', 0),
  };
}
