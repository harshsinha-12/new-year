import { createServer } from 'node:http';
import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { readWish, validateName } from './wish.mjs';
import { escapeHTML, renderWishImage } from './og.mjs';

const root = new URL('./', import.meta.url);
const sessionLifetime = 8 * 60 * 60 * 1000;
const baseHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

function signature(name, secret) {
  return createHmac('sha256', secret).update(`little-wishes:v1:2027:${name}`).digest('base64url');
}

function validSignature(name, token, secret) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(signature(name, secret)));
}

function passwordMatches(actual, expected) {
  const hash = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(actual), hash(expected));
}

async function bodyText(request) {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 4096) { await reader.cancel(); throw new RangeError('Request too large'); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function reply(body, status = 200, headers = {}) {
  return new Response(body, { status, headers: { ...baseHeaders, 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8', ...headers } });
}

function loginPage(error = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your little wish studio</title><link rel="stylesheet" href="/styles.css"></head><body class="login-page"><main class="login-card"><p class="login-mark" aria-hidden="true">✳</p><p class="eyebrow">A LITTLE SPACE, JUST FOR YOU</p><h1>Your wish<br><em>studio.</em></h1><p class="login-description">Lovely things begin here. Sign in to make a little magic for someone.</p><form method="post" action="/login"><label for="password">Your studio password</label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus aria-describedby="login-error"><p id="login-error" role="alert">${escapeHTML(error)}</p><button class="make-button">Open the studio <span aria-hidden="true">↗</span></button></form><p class="login-footnote">Your recipients receive only their postcard.</p></main></body></html>`;
}

function unavailablePage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A little wish is on its way</title><link rel="stylesheet" href="/styles.css"></head><body class="login-page"><main class="login-card"><p class="login-mark" aria-hidden="true">✧</p><p class="eyebrow">SOME THINGS ARE MADE JUST FOR YOU</p><h1>A little wish<br><em>is on its way.</em></h1><p class="login-description">This postcard needs its original link. Open the complete link you received to find your New Year wish.</p><p class="login-footnote">Here’s to a lovely 2027.</p></main></body></html>`;
}

export async function createHandler({ mode, signingSecret, creatorPassword, creatorOrigin, publicOrigin, now = Date.now }) {
  if (!['creator', 'recipient'].includes(mode)) throw new Error('SITE_MODE must be creator or recipient');
  if (!signingSecret || signingSecret.length < 32) throw new Error('SIGNING_SECRET must be at least 32 characters');
  if (mode === 'creator' && (!creatorPassword || creatorPassword.length < 12)) throw new Error('CREATOR_PASSWORD must be at least 12 characters');
  const publicBase = new URL(publicOrigin).origin;
  const creatorBase = mode === 'creator' ? new URL(creatorOrigin).origin : '';
  for (const origin of [publicBase, creatorBase].filter(Boolean)) {
    const address = new URL(origin);
    if (address.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname)) throw new Error('Non-local origins must use HTTPS');
  }
  const secureCookie = creatorBase.startsWith('https:');
  const sessions = new Map();
  const attempts = new Map();
  const imageCache = new Map();
  const template = await readFile(new URL('index.html', root), 'utf8');
  const illustration = template.match(/<svg class="midnight-art"[\s\S]*?<\/svg>/)[0];
  const files = new Map();
  for (const file of mode === 'creator' ? ['styles.css', 'app.mjs', 'wish.mjs'] : ['styles.css', 'recipient.mjs']) {
    files.set(`/${file}`, await readFile(new URL(file, root)));
  }

  function authenticated(request) {
    const token = request.headers.get('cookie')?.match(/(?:^|;\s*)wish_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    return token && (sessions.get(token) || 0) > now();
  }

  function recipientHTML(name, token) {
    const title = `Happy New Year, ${name}! ✦ 2027`;
    const wishLink = `${publicBase}/w/${token}/?${encodeURIComponent(name)}`;
    const imageLink = `${publicBase}/og/${token}.png?${encodeURIComponent(name)}`;
    const metadata = `<meta property="og:type" content="website"><meta property="og:title" content="${escapeHTML(title)}"><meta property="og:description" content="A little wish made just for you. Here’s to a lovely 2027."><meta property="og:url" content="${escapeHTML(wishLink)}"><meta property="og:image" content="${escapeHTML(imageLink)}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${escapeHTML(title)} An illustrated bear carries a golden star into 2027."><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escapeHTML(title)}"><meta name="twitter:image" content="${escapeHTML(imageLink)}"><link rel="canonical" href="${escapeHTML(wishLink)}">`;
    const length = Array.from(name).length;
    const nameClass = length > 35 ? ' very-long-name' : length > 14 ? ' long-name' : '';
    const displayedName = `${name}${/[.!?…。！？]$/u.test(name) ? '' : '.'}`;
    return template
      .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHTML(title)}</title>${metadata}`)
      .replace('href="styles.css"', 'href="/styles.css"')
      .replace('src="app.mjs"', 'src="/recipient.mjs"')
      .replace('<body>', '<body class="recipient-page">')
      .replace(/<a class="skip-link"[\s\S]*?<\/a>/, '')
      .replace(/<a class="wordmark"[\s\S]*?<\/a>/, '<span class="wordmark"><span aria-hidden="true">✳</span> little wishes<span class="wordmark-dot">.</span></span>')
      .replace(/<span id="recipient" class="recipient">[\s\S]*?<\/span>/, () => `<span id="recipient" class="recipient${nameClass}">${escapeHTML(displayedName)}</span>`)
      .replace(/<div class="greeting-actions">[\s\S]*?<\/div>/, '<p class="signature recipient-signature">with a little love, just for you</p>')
      .replace(/<a class="mobile-personalize"[\s\S]*?<\/a>/, '')
      .replace(/<section class="personalize"[\s\S]*?<\/section>/, '')
      .replace(/<dialog[\s\S]*?<\/dialog>/, '')
      .replace(/<noscript>[\s\S]*?<\/noscript>/, '');
  }

  return async function handle(request) {
    const url = new URL(request.url);
    const method = request.method;
    try {
      if (url.pathname === '/styles.css') return reply(files.get('/styles.css'), 200, { 'Content-Type': 'text/css; charset=utf-8' });
      if (mode === 'recipient') {
        if (!['GET', 'HEAD'].includes(method)) return reply('Not found', 404);
        if (files.has(url.pathname)) return reply(method === 'HEAD' ? null : files.get(url.pathname), 200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        const route = url.pathname.match(/^\/(w|og)\/([A-Za-z0-9_-]{43})(?:\/|\.png)$/);
        const wish = readWish(url.search);
        if (!route || wish.error || !wish.name || !validSignature(wish.name, route[2], signingSecret)) return reply(method === 'HEAD' ? null : unavailablePage(), 404);
        if (route[1] === 'og' && url.pathname.endsWith('.png')) {
          if (method === 'HEAD') return reply(null, 200, { 'Content-Type': 'image/png' });
          let png = imageCache.get(route[2]);
          if (!png) {
            png = renderWishImage(wish.name, illustration);
            if (imageCache.size >= 64) imageCache.delete(imageCache.keys().next().value);
            imageCache.set(route[2], png);
          }
          return reply(png, 200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
        }
        if (route[1] !== 'w' || !url.pathname.endsWith('/')) return reply('Not found', 404);
        return reply(method === 'HEAD' ? null : recipientHTML(wish.name, route[2]));
      }

      // The private role always authenticates before serving the composer or API.
      if (method === 'POST' && request.headers.get('origin') !== creatorBase) return reply('Origin not allowed', 403);
      if (url.pathname === '/login' && method === 'GET') return reply(loginPage());
      if (url.pathname === '/login' && method === 'POST') {
        const ip = request.headers.get('x-wish-peer') || 'shared';
        for (const [key, value] of attempts) if (value.until <= now()) attempts.delete(key);
        const attempt = attempts.get(ip) || { count: 0, until: now() + 15 * 60 * 1000 };
        if (attempt.count >= 8) return reply(loginPage('A few too many tries. Please come back in 15 minutes.'), 429, { 'Retry-After': '900' });
        if (attempts.size >= 1000 && !attempts.has(ip)) return reply('Please try again later', 429);
        const password = new URLSearchParams(await bodyText(request)).get('password') || '';
        if (!passwordMatches(password, creatorPassword)) {
          attempts.set(ip, { ...attempt, count: attempt.count + 1 });
          return reply(loginPage('That password didn’t quite match. Try again.'), 401);
        }
        attempts.delete(ip);
        for (const [key, expires] of sessions) if (expires <= now()) sessions.delete(key);
        if (sessions.size >= 32) sessions.delete(sessions.keys().next().value);
        const token = randomBytes(32).toString('hex');
        sessions.set(token, now() + sessionLifetime);
        return reply(null, 303, { Location: '/', 'Set-Cookie': `wish_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secureCookie ? '; Secure' : ''}` });
      }
      if (!authenticated(request)) {
        if (url.pathname.startsWith('/api/')) return reply(JSON.stringify({ error: 'Please sign in to your studio again.' }), 401, { 'Content-Type': 'application/json' });
        return reply(loginPage(), 401);
      }
      if (url.pathname === '/logout' && method === 'POST') {
        const token = request.headers.get('cookie')?.match(/wish_session=([a-f0-9]{64})/)?.[1];
        sessions.delete(token);
        return reply(null, 303, { Location: '/', 'Set-Cookie': `wish_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureCookie ? '; Secure' : ''}` });
      }
      if (url.pathname === '/api/wishes' && method === 'POST') {
        let data;
        try { data = JSON.parse(await bodyText(request)); } catch (error) { if (error instanceof RangeError) throw error; return reply('Invalid request', 400); }
        if (typeof data?.name !== 'string') return reply('A name is required', 400);
        const wish = validateName(data.name);
        if (wish.error) return reply(JSON.stringify({ error: wish.error }), 400, { 'Content-Type': 'application/json' });
        return reply(JSON.stringify({ url: `${publicBase}/w/${signature(wish.name, signingSecret)}/?${encodeURIComponent(wish.name)}` }), 200, { 'Content-Type': 'application/json' });
      }
      if (!['GET', 'HEAD'].includes(method)) return reply('Method not allowed', 405);
      if (files.has(url.pathname)) return reply(method === 'HEAD' ? null : files.get(url.pathname), 200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      if (['/', '/index.html'].includes(url.pathname)) {
        const html = template.replace('<body>', '<body data-site-mode="creator">').replace('</header>', '<form class="logout-form" method="post" action="/logout"><button type="submit">Sign out ↗</button></form></header>');
        return reply(method === 'HEAD' ? null : html);
      }
      return reply('Not found', 404);
    } catch (error) {
      if (error instanceof RangeError) return reply('Request too large', 413);
      console.error('Wish request failed:', error.message);
      return reply('A little hiccup. Please try your wish again.', 500);
    }
  };
}

export function serve(handler, port, host = '127.0.0.1') {
  return createServer(async (req, res) => {
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      // Never trust a client-supplied peer header for login rate limiting.
      headers.set('x-wish-peer', req.socket.remoteAddress || 'unknown');
      const origin = `http://${host}:${port}`;
      const request = new Request(new URL(req.url, origin), { method: req.method, headers, ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: Readable.toWeb(req), duplex: 'half' }) });
      const response = await handler(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch { res.writeHead(500); res.end('Something went wrong.'); }
  }).listen(port, host);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const mode = process.env.SITE_MODE;
  const port = Number(process.env.PORT || 4173);
  const handler = await createHandler({ mode, signingSecret: process.env.SIGNING_SECRET, creatorPassword: process.env.CREATOR_PASSWORD, creatorOrigin: process.env.CREATOR_ORIGIN, publicOrigin: process.env.PUBLIC_ORIGIN });
  serve(handler, port, process.env.HOST || '127.0.0.1');
  console.log(`Little wishes ${mode} listening on port ${port}`);
}
