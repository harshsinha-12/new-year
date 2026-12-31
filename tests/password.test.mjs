import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, environmentConfig } from '../server.mjs';

const config = {
  mode: 'creator', creatorOrigin: 'https://creator.example.test', publicOrigin: 'https://public.example.test',
  signingSecret: 'local-test-signing-secret-only-2027', authSecret: 'local-test-auth-secret-only-2027-long',
  username: 'local-test-owner', password: 'local-test-password-only-2027',
};
const cookieValue = response => response.headers.getSetCookie()[0]?.split(';')[0];
const visit = (handler, cookie = '') => handler(new Request(config.creatorOrigin, { headers: { Cookie: cookie } }));
function login(handler, username = config.username, password = config.password, headers = {}, body) {
  return handler(new Request(`${config.creatorOrigin}/auth/login`, { method: 'POST', headers: { Origin: config.creatorOrigin, 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: body ?? new URLSearchParams({ username, password }) }));
}

test('password configuration is the default, fails closed, and ignores legacy OIDC env', async () => {
  const env = { SITE_MODE: 'creator', CREATOR_USERNAME: config.username, CREATOR_PASSWORD: config.password, AUTH_SECRET: config.authSecret, SIGNING_SECRET: config.signingSecret, CREATOR_ORIGIN: config.creatorOrigin, PUBLIC_ORIGIN: config.publicOrigin, OIDC_OWNER_SUBJECTS: 'malformed', OIDC_ISSUER: 'invalid' };
  const handler = await createHandler(environmentConfig(env));
  assert.equal((await login(handler)).status, 303);
  const publicHandler = await createHandler(environmentConfig({ ...env, SITE_MODE: 'recipient', CREATOR_AUTH_MODE: 'oidc' }));
  assert.equal((await publicHandler(new Request(config.publicOrigin))).status, 200);
  assert.throws(() => environmentConfig({ ...env, CREATOR_AUTH_MODE: 'oidc' }));
  for (const [change, message] of [
    [{ username: undefined }, /CREATOR_USERNAME/], [{ username: ' owner ' }, /CREATOR_USERNAME/],
    [{ username: 'x'.repeat(129) }, /CREATOR_USERNAME/], [{ password: undefined }, /CREATOR_PASSWORD/],
    [{ password: 'too-short' }, /CREATOR_PASSWORD/], [{ password: 'x'.repeat(1025) }, /CREATOR_PASSWORD/],
    [{ authSecret: undefined }, /AUTH_SECRET/], [{ authSecret: config.signingSecret }, /differ/],
    [{ password: config.authSecret }, /differ/], [{ authMode: 'typo' }, /CREATOR_AUTH_MODE/],
    [{ authMode: 'oidc' }, /OIDC/],
  ]) await assert.rejects(createHandler({ ...config, ...change }), message);
  const html = await (await visit(handler)).text();
  assert.match(html, /autocomplete="username"/);
  assert.match(html, /type="password" autocomplete="current-password"/);
  assert.doesNotMatch(html, /Sign in with your provider|local-test-owner|local-test-password/);
  assert.equal((await handler(new Request(`${config.creatorOrigin}/auth/callback?code=anything`))).status, 404);
});

test('password sessions survive fresh instances and expire or fail after tampering/config changes', async () => {
  let now = Date.now();
  const handler = await createHandler({ ...config, now: () => now });
  const response = await login(handler);
  assert.equal(response.status, 303);
  const cookie = cookieValue(response);
  const header = response.headers.getSetCookie()[0];
  assert.match(header, /^__Host-wish_session=/);
  assert.match(header, /HttpOnly; SameSite=Lax; Path=\/; Max-Age=28800; Secure/);
  assert.doesNotMatch(header, /Domain=|local-test/);
  assert.equal((await visit(await createHandler(config), cookie)).status, 200);
  for (const change of [{ password: 'changed-test-password-only-2027' }, { username: 'changed-owner' }, { authSecret: 'different-local-test-secret-only-2027' }, { creatorOrigin: 'https://different.example.test' }]) {
    assert.equal((await visit(await createHandler({ ...config, ...change }), cookie)).status, 401);
  }
  assert.equal((await visit(handler, cookie.replace(/=(.)/, (_, c) => `=${c === 'a' ? 'b' : 'a'}`))).status, 401);
  assert.equal((await visit(handler, '__Host-wish_session=' + 'a'.repeat(9000))).status, 401);
  now += 28800001;
  assert.equal((await visit(handler, cookie)).status, 401);
});

test('wrong credentials, CSRF, oversized and ambiguous login requests never authorize', async () => {
  const handler = await createHandler(config);
  for (const [username, password] of [['wrong', config.password], [config.username, 'wrong'], ['', ''], [config.username.toUpperCase(), config.password]]) {
    const response = await login(handler, username, password);
    assert.equal(response.status, 401);
    assert.equal(cookieValue(response), undefined);
    assert.doesNotMatch(await response.text(), /value="wrong"|local-test-password/);
  }
  for (const Origin of ['https://other.test', 'null', '']) assert.equal((await login(handler, undefined, undefined, { Origin })).status, 403);
  assert.equal((await login(handler, undefined, undefined, { 'Content-Type': 'application/json' })).status, 415);
  assert.equal((await login(handler, undefined, undefined, {}, 'username=x&username=y&password=z')).status, 400);
  assert.equal((await login(handler, undefined, undefined, {}, 'x'.repeat(5000))).status, 413);
  const cookie = cookieValue(await login(handler));
  const request = (path, origin) => handler(new Request(`${config.creatorOrigin}${path}`, { method: 'POST', headers: { Cookie: cookie, ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify({ to: 'Recipient', from: 'Sender' }) }));
  assert.equal((await request('/api/wishes')).status, 403);
  assert.equal((await request('/logout')).status, 403);
  assert.equal((await request('/api/wishes', config.creatorOrigin)).status, 200);
  const logout = await request('/logout', config.creatorOrigin);
  assert.equal(logout.status, 303);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await visit(handler, cookieValue(logout))).status, 401);
});

test('login work has a fixed attempt budget and concurrency bound, recovering after the window', async () => {
  let now = Date.now();
  const handler = await createHandler({ ...config, now: () => now });
  for (let i = 0; i < 10; i++) assert.equal((await login(handler, 'wrong', 'wrong')).status, 401);
  const limited = await login(handler);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  assert.equal(cookieValue(limited), undefined);
  now += 60001;
  assert.equal((await login(handler)).status, 303);
  const other = await createHandler(config);
  const responses = await Promise.all(Array.from({ length: 6 }, () => login(other)));
  assert.equal(responses.filter(response => response.status === 303).length, 2);
  assert.equal(responses.filter(response => response.status === 429).length, 4);
});
