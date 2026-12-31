import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Resvg } from '@resvg/resvg-js';
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createHandler } from '../server.mjs';
import { renderWishSVG } from '../og.mjs';
import { startMockProvider } from './support/mock-provider.mjs';

let provider;
before(async () => { provider = await startMockProvider(); });
after(async () => { await provider?.close(); });
const base = { authMode: 'oidc', signingSecret: 'test-signing-secret-not-a-production-key-2027', authSecret: 'test-auth-secret-not-a-production-key-2027', creatorOrigin: 'http://127.0.0.1:4173', publicOrigin: 'http://127.0.0.1:4174' };
const cookieValue = response => response.headers.getSetCookie()[0]?.split(';')[0];
async function signIn(creator, identity = 'owner', changeCallback = url => url, cookieOverride) {
  const start = await creator(new Request(`${base.creatorOrigin}/auth/login`));
  assert.equal(start.status, 303);
  const auth = await fetch(start.headers.get('location'), { method: 'POST', body: `identity=${identity}`, redirect: 'manual' });
  assert.equal(auth.status, 303);
  const callback = await creator(new Request(changeCallback(new URL(auth.headers.get('location'))), { headers: { Cookie: cookieOverride ?? cookieValue(start) } }));
  return { start, callback, callbackURL: auth.headers.get('location'), cookie: cookieValue(callback) };
}
async function setup({ login = true, identity = 'owner', ...extra } = {}) {
  const config = { ...base, ...provider, ...extra };
  const creator = await createHandler({ ...config, mode: 'creator' });
  const recipient = await createHandler({ ...config, mode: 'recipient' });
  const session = login ? await signIn(creator, identity) : {};
  const issue = async (to = 'Santosh', from = 'Harsh', headers = {}) => creator(new Request(`${base.creatorOrigin}/api/wishes`, { method: 'POST', headers: { Origin: base.creatorOrigin, Cookie: session.cookie || '', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ to, from }) }));
  return { creator, recipient, ...session, issue, config };
}

test('explicit OIDC mode and missing provider configuration fail closed', async () => {
  await assert.rejects(createHandler({ ...base, mode: 'public' }), /SITE_MODE/);
  await assert.rejects(createHandler({ ...base, mode: 'recipient', signingSecret: '' }), /SIGNING_SECRET/);
  await assert.rejects(createHandler({ ...base, mode: 'creator' }), /OIDC/);
  await assert.rejects(createHandler({ ...base, ...provider, mode: 'creator', ownerSubjects: [] }), /OIDC/);
  await assert.rejects(createHandler({ ...base, ...provider, mode: 'creator', authSecret: '' }), /AUTH_SECRET/);
  await assert.rejects(createHandler({ ...base, ...provider, mode: 'creator', issuer: 'http://provider.example.test' }), /HTTPS/);
  const { creator } = await setup({ login: false });
  const page = await creator(new Request(base.creatorOrigin));
  assert.equal(page.status, 401);
  assert.doesNotMatch(await page.text(), /type="password"|studio password/);
  for (const path of ['/app.mjs', '/wish.mjs']) assert.equal((await creator(new Request(`${base.creatorOrigin}${path}`))).status, 401);
});

test('complete OIDC code/PKCE/JWKS login issues secure stateless owner sessions', async () => {
  const { creator, callback, cookie, issue, config } = await setup();
  assert.equal(callback.status, 303);
  assert.match(callback.headers.getSetCookie()[0], /HttpOnly; SameSite=Lax/);
  assert.equal(callback.headers.getSetCookie().length, 2);
  const restarted = await createHandler({ ...config, mode: 'creator' });
  const response = await restarted(new Request(base.creatorOrigin, { headers: { Cookie: cookie } }));
  assert.equal(response.status, 200);
  assert.match(await response.text(), /data-site-mode="creator"/);
  assert.equal((await issue()).status, 200);
  const forbidden = await issue('A', 'B', { Origin: 'https://elsewhere.test' });
  assert.equal(forbidden.status, 403);
  const logout = await creator(new Request(`${base.creatorOrigin}/logout`, { method: 'POST', headers: { Origin: base.creatorOrigin, Cookie: cookie } }));
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  const signedOut = await creator(new Request(`${base.creatorOrigin}/api/wishes`, { method: 'POST', headers: { Origin: base.creatorOrigin, Cookie: cookieValue(logout) } }));
  assert.equal(signedOut.status, 401);
  const expired = await createHandler({ ...config, mode: 'creator', now: () => Date.now() + 9 * 60 * 60 * 1000 });
  assert.equal((await expired(new Request(base.creatorOrigin, { headers: { Cookie: cookie } }))).status, 401);
  const removed = await createHandler({ ...config, mode: 'creator', ownerSubjects: ['different-owner'] });
  assert.equal((await removed(new Request(base.creatorOrigin, { headers: { Cookie: cookie } }))).status, 401);
  const forgedCookie = cookie.replace(/=(.)/, (_, c) => `=${c === 'a' ? 'b' : 'a'}`);
  assert.equal((await creator(new Request(base.creatorOrigin, { headers: { Cookie: forgedCookie } }))).status, 401);
});

test('non-owner, unverified identity, invalid state, absent transaction and code replay are rejected', async () => {
  const { creator } = await setup({ login: false });
  for (const identity of ['visitor', 'unverified']) assert.equal((await signIn(creator, identity)).callback.status, 403);
  assert.equal((await signIn(creator, 'owner', url => { url.searchParams.set('state', 'wrong'); return url; })).callback.status, 403);
  assert.equal((await signIn(creator, 'owner', url => url, '')).callback.status, 403);
  const valid = await signIn(creator);
  const replay = await creator(new Request(valid.callbackURL, { headers: { Cookie: cookieValue(valid.start) } }));
  assert.equal(replay.status, 403);
});

for (const [name, options] of [
  ['nonce', { transformClaims: claims => ({ ...claims, nonce: 'wrong' }) }],
  ['issuer', { transformClaims: claims => ({ ...claims, iss: 'https://other.example.test' }) }],
  ['audience', { transformClaims: claims => ({ ...claims, aud: 'another-client' }) }],
  ['signature', { wrongSignature: true }],
]) test(`OIDC rejects an invalid ID token ${name}`, async t => {
  const mock = await startMockProvider(options);
  t.after(() => mock.close());
  const { creator } = await setup({ login: false, ...mock });
  assert.equal((await signIn(creator)).callback.status, 403);
});

test('public landing needs no login, shows both names in metadata, and retains the composer', async () => {
  const { recipient, issue } = await setup({ login: false });
  const response = await recipient(new Request(`${base.publicOrigin}/?to=Harsh&from=Santosh`));
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /og:title" content="Happy New Year, Harsh! From Santosh/);
  assert.match(html, /id="sender" class="sender">From Santosh/);
  assert.match(html, /id="wish-form"/);
  assert.match(html, /id="to"/);
  assert.match(html, /id="from"/);
  assert.match(html, /id="copy-link"/);
  assert.doesNotMatch(html, /Sign out|Sign in|\/auth\/|\/logout/);
  assert.equal((await recipient(new Request(base.publicOrigin))).status, 200);
  assert.equal((await recipient(new Request(`${base.publicOrigin}/?Harsh`))).status, 200);
  assert.equal((await issue()).status, 401);
  for (const path of ['/api/wishes', '/login', '/auth/login', '/auth/callback', '/server.mjs', '/auth.mjs', '/.env', '/package.json']) {
    assert.equal((await recipient(new Request(`${base.publicOrigin}${path}`))).status, 404);
  }
  assert.equal((await recipient(new Request(`${base.publicOrigin}/api/wishes`, { method: 'POST', body: '{"to":"A","from":"B"}' }))).status, 404);
});

test('signed personal greeting has both names and absolutely no composer or studio navigation', async () => {
  const { issue, recipient } = await setup();
  const { url } = await (await issue()).json();
  assert.match(new URL(url).pathname, /^\/w\/v2\//);
  const response = await recipient(new Request(url));
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /og:title" content="Happy New Year, Santosh! From Harsh/);
  assert.match(html, /id="sender" class="sender">From Harsh/);
  assert.match(html, /src="\/recipient.mjs"/);
  assert.doesNotMatch(html, /<form|<input|id="copy-link"|Make a wish|Sign out|\/auth\/|\/api\/|src="\/app.mjs"/);
  assert.equal((await recipient(new Request(url, { method: 'HEAD' }))).status, 200);
  for (const changed of [url.replace('to=Santosh', 'to=Other'), url.replace('from=Harsh', 'from=Other'), url.replace('&from=Harsh', ''), `${url}&from=Other`, `${url}&extra=Other`, url.replace('to=Santosh', 'to=%ZZ'), url.replace('/v2/', '/')]) {
    assert.equal((await recipient(new Request(changed))).status, 404, changed);
  }
});

test('existing one-name signed links and images still work with the original secret', async () => {
  const { recipient } = await setup({ login: false });
  for (const name of ['Harsh', 'A+B', 'हर्ष 李明', 'to=Harsh&from=Santosh']) {
    const token = createHmac('sha256', base.signingSecret).update(`little-wishes:v1:2027:${name}`).digest('base64url');
    const url = `${base.publicOrigin}/w/${token}/?${encodeURIComponent(name)}`;
    const response = await recipient(new Request(url));
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.doesNotMatch(html, /id="wish-form"|id="copy-link"/);
    const previewURL = html.match(/property="og:image" content="([^"]+)"/)[1];
    assert.match(previewURL, /\/og\/r2\//);
    assert.equal((await recipient(new Request(previewURL, { method: 'HEAD' }))).status, 200);
    assert.equal((await recipient(new Request(`${url}&from=Other`))).status, 404);
    assert.equal((await recipient(new Request(`${base.publicOrigin}/og/${token}.png?${encodeURIComponent(name)}`, { method: 'HEAD' }))).status, 200);
  }
});

test('escaping, validation, payload size and real two-name PNG for public and personal links', async () => {
  const { issue, creator, recipient, cookie } = await setup();
  const to = '<script>"Zoë & हर्ष + ✨"</script>';
  const from = '<b>李明 & Léa</b>';
  const { url } = await (await issue(to, from)).json();
  const html = await (await recipient(new Request(url))).text();
  assert.doesNotMatch(html, /<script>"Zoë|<b>李明/);
  assert.match(html, /From &lt;b&gt;李明 &amp; Léa&lt;\/b&gt;/);
  for (const imageURL of [html.match(/property="og:image" content="([^"]+)"/)[1].replaceAll('&amp;', '&'), `${base.publicOrigin}/og.png?to=Harsh&from=Santosh`]) {
    const response = await recipient(new Request(imageURL));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await response.arrayBuffer());
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    if (imageURL.includes('/v2/')) assert.equal((await recipient(new Request(imageURL.replace('from=', 'from=Other')))).status, 404);
  }
  const template = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const preview = await recipient(new Request(`${base.publicOrigin}/og/r2.png?to=Mosin&from=Harsh`));
  assert.equal(preview.status, 200);
  const data = Buffer.from(await preview.arrayBuffer()).toString('base64');
  const { pixels } = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><image width="1200" height="630" href="data:image/png;base64,${data}"/></svg>`).render();
  for (const [label, top, bottom, ink] of [
    ['greeting', 130, 270, [41, 62, 57]],
    ['recipient', 285, 370, [171, 80, 57]],
    ['sender', 440, 472, [171, 80, 57]],
    ['wish', 505, 554, [98, 103, 88]],
  ]) {
    let inkPixels = 0;
    for (let y = top; y < bottom; y++) {
      for (let x = 75; x < 625; x++) {
        const i = (y * 1200 + x) * 4;
        if (ink.every((channel, offset) => pixels[i + offset] === channel)) inkPixels++;
      }
    }
    assert.ok(inkPixels > 50, `Missing ${label} text in the actual PNG`);
  }
  const svg = renderWishSVG({ to: 'Harsh', from: 'Santosh' }, template.match(/<svg class="midnight-art"[\s\S]*?<\/svg>/)[0]);
  assert.match(svg, />Harsh\.</);
  assert.match(svg, />From Santosh</);
  for (const value of ['', 'a'.repeat(81), 123, null]) {
    assert.equal((await issue(value, 'B')).status, 400);
    assert.equal((await issue('A', value)).status, 400);
  }
  const huge = new Request(`${base.creatorOrigin}/api/wishes`, { method: 'POST', headers: { Origin: base.creatorOrigin, Cookie: cookie }, body: 'x'.repeat(5000) });
  assert.equal((await creator(huge)).status, 413);
});

test('HTTPS owner cookies are Secure and host-only; transaction expiry fails closed', async () => {
  const secure = await setup({ creatorOrigin: 'https://127.0.0.1:4173' });
  assert.match(secure.callback.headers.getSetCookie()[0], /^__Host-wish_session=/);
  assert.match(secure.callback.headers.getSetCookie()[0], /; Secure/);
  assert.doesNotMatch(secure.callback.headers.getSetCookie()[0], /Domain=/);
  let now = Date.now();
  const { creator } = await setup({ login: false, now: () => now });
  const login = await signIn(creator, 'owner', url => { now += 601000; return url; });
  assert.equal(login.callback.status, 403);
});

test('production refuses a loopback HTTP identity provider', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(createHandler({ ...base, ...provider, mode: 'creator' }), /HTTPS/);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});
