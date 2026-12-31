import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../server.mjs';

const config = { signingSecret: 'test-secret-only-not-a-production-key-2027', creatorPassword: 'test-studio-password', creatorOrigin: 'https://studio.example.test', publicOrigin: 'https://wishes.example.test' };

async function setup() {
  let clock = 1000000;
  const creator = await createHandler({ ...config, mode: 'creator', now: () => clock });
  const recipient = await createHandler({ ...config, mode: 'recipient' });
  const login = await creator(new Request(`${config.creatorOrigin}/login`, { method: 'POST', headers: { Origin: config.creatorOrigin }, body: 'password=test-studio-password' }));
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const issue = async name => creator(new Request(`${config.creatorOrigin}/api/wishes`, { method: 'POST', headers: { Origin: config.creatorOrigin, Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }));
  return { creator, recipient, cookie, login, issue, expire: () => { clock += 9 * 60 * 60 * 1000; } };
}

test('creator fails closed without secrets or a valid role', async () => {
  await assert.rejects(createHandler({ ...config, mode: 'public' }), /SITE_MODE/);
  await assert.rejects(createHandler({ ...config, mode: 'creator', signingSecret: '' }), /SIGNING_SECRET/);
  await assert.rejects(createHandler({ ...config, mode: 'creator', creatorPassword: '' }), /CREATOR_PASSWORD/);
});

test('the private composer and issuing API require an authenticated session', async () => {
  const { creator, login, cookie } = await setup();
  assert.equal((await creator(new Request(`${config.creatorOrigin}/`))).status, 401);
  assert.equal((await creator(new Request(`${config.creatorOrigin}/app.mjs`))).status, 401);
  assert.equal((await creator(new Request(`${config.creatorOrigin}/api/wishes`, { method: 'POST', headers: { Origin: config.creatorOrigin } }))).status, 401);
  assert.equal(login.status, 303);
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.match(login.headers.get('set-cookie'), /; Secure/);
  const composer = await creator(new Request(`${config.creatorOrigin}/?Harsh`, { headers: { Cookie: cookie } }));
  assert.equal(composer.status, 200);
  assert.match(await composer.text(), /data-site-mode="creator"/);
});

test('login rejects the wrong password, cross-origin posts, and repeated guesses', async () => {
  const { creator } = await setup();
  const post = origin => new Request(`${config.creatorOrigin}/login`, { method: 'POST', headers: { Origin: origin }, body: 'password=wrong' });
  assert.equal((await creator(post('https://elsewhere.test'))).status, 403);
  for (let i = 0; i < 8; i++) assert.equal((await creator(post(config.creatorOrigin))).status, 401);
  assert.equal((await creator(post(config.creatorOrigin))).status, 429);
});

test('expired and logged-out sessions cannot issue wishes', async () => {
  const session = await setup();
  session.expire();
  assert.equal((await session.issue('Harsh')).status, 401);
  const fresh = await setup();
  const logout = await fresh.creator(new Request(`${config.creatorOrigin}/logout`, { method: 'POST', headers: { Origin: config.creatorOrigin, Cookie: fresh.cookie } }));
  assert.equal(logout.status, 303);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await fresh.issue('Harsh')).status, 401);
});

test('a signed public link contains the bare name query and server-rendered greeting', async () => {
  const { issue, recipient } = await setup();
  const issued = await issue('Harsh');
  assert.equal(issued.status, 200);
  const { url } = await issued.json();
  assert.equal(new URL(url).search, '?Harsh');
  const response = await recipient(new Request(url));
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<span id="recipient" class="recipient">Harsh\.<\/span>/);
  assert.match(html, /og:title" content="Happy New Year, Harsh!/);
  assert.match(html, /og:image" content="https:\/\/wishes.example.test\/og\//);
  assert.match(html, /src="\/recipient.mjs"/);
  assert.doesNotMatch(html, /id="wish-form"|id="copy-link"|id="reset-wish"|mobile-personalize|src="app.mjs"/);
});

test('recipient cannot create wishes or use changed, unsigned, or malformed names', async () => {
  const { issue, recipient } = await setup();
  const { url } = await (await issue('Harsh')).json();
  assert.equal((await recipient(new Request(url.replace('?Harsh', '?Ava')))).status, 404);
  assert.equal((await recipient(new Request(url.replace('?Harsh', '?%ZZ')))).status, 404);
  assert.equal((await recipient(new Request(`${config.publicOrigin}/?Harsh`))).status, 404);
  assert.equal((await recipient(new Request(`${config.publicOrigin}/api/wishes`, { method: 'POST', body: '{"name":"Ava"}' }))).status, 404);
  for (const path of ['/app.mjs', '/wish.mjs', '/server.mjs', '/.env', '/package.json', '/login']) assert.equal((await recipient(new Request(`${config.publicOrigin}${path}`))).status, 404);
});

test('server-rendered names and metadata escape HTML, including punctuation and Unicode', async () => {
  const { issue, recipient } = await setup();
  const name = '<script>"Zoë & हर्ष + ✨"</script>';
  const { url } = await (await issue(name)).json();
  const response = await recipient(new Request(url));
  const html = await response.text();
  assert.doesNotMatch(html, /<script>"Zoë/);
  assert.match(html, /&lt;script&gt;&quot;Zoë &amp; हर्ष \+ ✨&quot;&lt;\/script&gt;/);
  assert.equal((await recipient(new Request(url, { method: 'HEAD' }))).status, 200);
});

test('issuance rejects blank, oversized, and invalid payloads', async () => {
  const { issue, creator, cookie } = await setup();
  for (const name of ['', ' '.repeat(4), 'a'.repeat(81), 123, null]) assert.equal((await issue(name)).status, 400);
  const huge = new Request(`${config.creatorOrigin}/api/wishes`, { method: 'POST', headers: { Origin: config.creatorOrigin, Cookie: cookie }, body: 'x'.repeat(5000) });
  assert.equal((await creator(huge)).status, 413);
});

test('Open Graph serves a real 1200 by 630 PNG without authentication', async () => {
  const { issue, recipient } = await setup();
  const { url } = await (await issue('Harsh')).json();
  const html = await (await recipient(new Request(url))).text();
  const imageURL = html.match(/property="og:image" content="([^"]+)"/)[1];
  const response = await recipient(new Request(imageURL));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await response.arrayBuffer());
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.equal((await recipient(new Request(imageURL, { method: 'HEAD' }))).status, 200);
  assert.equal((await recipient(new Request(imageURL.replace('?Harsh', '?Ava')))).status, 404);
});
