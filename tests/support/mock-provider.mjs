// Local test identity provider only. Never imported by the production server.
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';

export async function startMockProvider({ port = 0, transformClaims = claims => claims, wrongSignature = false } = {}) {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const wrongKey = wrongSignature ? (await generateKeyPair('RS256')).privateKey : privateKey;
  const jwk = { ...await exportJWK(publicKey), kid: 'local-test-key', use: 'sig', alg: 'RS256' };
  const codes = new Map();
  let issuer;
  const clientId = 'local-test-client';
  const clientSecret = 'local-test-client-secret';
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const json = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
      if (url.pathname === '/.well-known/openid-configuration') return json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], token_endpoint_auth_methods_supported: ['client_secret_post'], code_challenge_methods_supported: ['S256'] });
      if (url.pathname === '/jwks') return json({ keys: [jwk] });
      if (url.pathname === '/authorize' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Local mock identity provider</title></head><body><h1>Local mock identity provider</h1><p>Test accounts only. No real account, password, or email.</p><form method="post"><button name="identity" value="owner">Continue as local test owner</button><button name="identity" value="visitor">Continue as local test visitor</button><button name="identity" value="unverified">Continue as unverified test owner</button></form></body></html>');
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      const params = new URLSearchParams(body);
      if (url.pathname === '/authorize' && req.method === 'POST') {
        const redirect = new URL(url.searchParams.get('redirect_uri'));
        if (!['127.0.0.1', 'localhost'].includes(redirect.hostname) || redirect.pathname !== '/auth/callback' || url.searchParams.get('client_id') !== clientId || !url.searchParams.get('code_challenge')) return json({ error: 'invalid_request' }, 400);
        const code = randomBytes(24).toString('base64url');
        codes.set(code, { challenge: url.searchParams.get('code_challenge'), nonce: url.searchParams.get('nonce'), redirect: redirect.href, identity: params.get('identity') || 'visitor' });
        redirect.searchParams.set('code', code);
        redirect.searchParams.set('state', url.searchParams.get('state'));
        res.writeHead(303, { Location: redirect.href });
        return res.end();
      }
      if (url.pathname === '/token' && req.method === 'POST') {
        const code = codes.get(params.get('code'));
        codes.delete(params.get('code'));
        if (!code || params.get('client_id') !== clientId || params.get('client_secret') !== clientSecret || params.get('redirect_uri') !== code.redirect || createHash('sha256').update(params.get('code_verifier') || '').digest('base64url') !== code.challenge) return json({ error: 'invalid_grant' }, 400);
        const claims = transformClaims({ sub: code.identity === 'visitor' ? 'local-test-visitor' : 'local-test-owner', email: 'fixture@example.test', email_verified: code.identity !== 'unverified', nonce: code.nonce, iss: issuer, aud: clientId, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 });
        const token = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).sign(wrongKey);
        return json({ access_token: 'local-unused-access-token', token_type: 'Bearer', expires_in: 300, id_token: token });
      }
      return json({ error: 'not_found' }, 404);
    } catch { return json({ error: 'mock_provider_error' }, 500); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  issuer = `http://127.0.0.1:${server.address().port}`;
  return { issuer, clientId, clientSecret, ownerSubjects: ['local-test-owner'], close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
