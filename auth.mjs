import * as oidc from 'openid-client';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { createHash } from 'node:crypto';

export const isLoopback = url => ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);

export function createOwnerAuth({ creatorOrigin, issuer, clientId, clientSecret, ownerSubjects, authSecret, now = Date.now }) {
  if (!issuer || !clientId || !clientSecret || !Array.isArray(ownerSubjects) || !ownerSubjects.length || ownerSubjects.some(subject => typeof subject !== 'string' || !subject.trim())) {
    throw new Error('Creator requires OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and OIDC_OWNER_SUBJECTS (JSON array of verified provider subject IDs)');
  }
  if (!authSecret || authSecret.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters');
  const insecure = new URL(issuer).protocol === 'http:' && isLoopback(issuer) && isLoopback(creatorOrigin) && process.env.NODE_ENV !== 'production';
  if (new URL(issuer).protocol !== 'https:' && !insecure) throw new Error('OIDC_ISSUER must use HTTPS (loopback mock allowed only outside production)');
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
    const value = request.headers.get('cookie')?.split(/;\s*/).find(item => item.startsWith(`${cookieName(purpose)}=`))?.split('=').slice(1).join('=');
    if (!value) return null;
    try {
      const { payload } = await jwtDecrypt(value, key, { issuer: creatorOrigin, audience: `wish:${purpose}`, keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'], currentDate: new Date(now()), requiredClaims: ['iat', 'exp'] });
      return payload;
    } catch { return null; }
  }
  return {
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
      return Boolean(session?.verified === true && session.provider === issuer && ownerSubjects.includes(session.sub));
    },
    clearTransaction: () => cookie('transaction', '', 0),
    logout: () => cookie('session', '', 0),
  };
}
