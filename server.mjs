import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { readWish, readCard, validateCard, cardURL, greetingTitle } from './wish.mjs';
import { escapeHTML, renderWishImage } from './og.mjs';
import { createOwnerAuth, isLoopback } from './auth.mjs';

const root = new URL('./', import.meta.url);
const baseHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

// Preserve v1 exactly. v2 binds both names with an unambiguous, versioned payload.
function signature(wish, secret, legacy = false) {
  return createHmac('sha256', secret).update(legacy ? `little-wishes:v1:2027:${wish.to}` : JSON.stringify(['little-wishes', 'v2', 2027, wish.to, wish.from])).digest('base64url');
}
function validSignature(wish, token, secret, legacy) {
  return /^[A-Za-z0-9_-]{43}$/.test(token) && timingSafeEqual(Buffer.from(token), Buffer.from(signature(wish, secret, legacy)));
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
function loginPage(brandStar, error = '', mode = 'password') {
  const control = mode === 'password'
    ? '<form class="login-form" method="post" action="/auth/login"><label for="username">Username</label><input id="username" name="username" type="text" autocomplete="username" maxlength="128" required><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="1024" required><button class="make-button" type="submit">Sign in <span aria-hidden="true">↗</span></button></form>'
    : '<a class="make-button" href="/auth/login">Sign in with your provider <span aria-hidden="true">↗</span></a>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your little wish studio</title><link rel="stylesheet" href="/styles.css"></head><body class="login-page"><main class="login-card"><p class="login-mark" aria-hidden="true">${brandStar}</p><p class="eyebrow">A LITTLE SPACE, JUST FOR YOU</p><h1>Your wish<br><em>studio.</em></h1><p class="login-description">Sign in to make a personal postcard.</p><p id="login-error" role="alert">${escapeHTML(error)}</p>${control}<p class="login-footnote">Your recipients receive only their postcard.</p></main></body></html>`;
}
function unavailablePage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>A little wish is on its way</title><link rel="stylesheet" href="/styles.css"></head><body class="login-page"><main class="login-card"><p class="login-mark" aria-hidden="true">✧</p><p class="eyebrow">SOME THINGS ARE MADE JUST FOR YOU</p><h1>A little wish<br><em>is on its way.</em></h1><p class="login-description">This postcard needs its original link. Open the complete link you received to find your New Year wish.</p><p class="login-footnote">Here’s to a lovely 2027.</p></main></body></html>`;
}

export async function createHandler({ mode, signingSecret, creatorOrigin, publicOrigin, ...authConfig }) {
  if (!['creator', 'recipient'].includes(mode)) throw new Error('SITE_MODE must be creator or recipient');
  if (!signingSecret || signingSecret.length < 32) throw new Error('SIGNING_SECRET must be at least 32 characters');
  const publicBase = new URL(publicOrigin).origin;
  const creatorBase = mode === 'creator' ? new URL(creatorOrigin).origin : '';
  for (const origin of [publicBase, creatorBase].filter(Boolean)) {
    if (new URL(origin).protocol !== 'https:' && !(new URL(origin).protocol === 'http:' && isLoopback(origin))) throw new Error('Non-local origins must use HTTPS');
  }
  if (mode === 'creator' && authConfig.authSecret === signingSecret) throw new Error('AUTH_SECRET must differ from SIGNING_SECRET');
  const auth = mode === 'creator' ? await createOwnerAuth({ ...authConfig, creatorOrigin: creatorBase }) : null;
  const imageCache = new Map();
  const template = await readFile(new URL('index.html', root), 'utf8');
  const brandStar = template.match(/<svg class="brand-star"[\s\S]*?<\/svg>/)[0];
  const description = template.match(/<p class="wish-message">([^<]+)<\/p>/)[1];
  const illustration = template.match(/<svg class="midnight-art"[\s\S]*?<\/svg>/)[0];
  const files = new Map();
  for (const file of ['styles.css', 'app.mjs', 'wish.mjs', 'recipient.mjs']) files.set(`/${file}`, await readFile(new URL(file, root)));

  function cardHTML(wish, { personal = false, token = '', legacy = false, studio = false } = {}) {
    const title = greetingTitle(wish);
    const wishLink = personal ? legacy ? `${publicBase}/w/${token}/?${encodeURIComponent(wish.to)}` : cardURL(`${publicBase}/w/v2/${token}/`, wish) : cardURL(studio ? creatorBase : publicBase, wish);
    const imageLink = personal ? legacy ? `${publicBase}/og/r2/${token}.png?${encodeURIComponent(wish.to)}` : cardURL(`${publicBase}/og/r2/v2/${token}.png`, wish) : cardURL(`${publicBase}/og/r2.png`, wish);
    const metadata = `<meta property="og:type" content="website"><meta property="og:title" content="${escapeHTML(title)}"><meta property="og:description" content="${escapeHTML(description)}"><meta property="og:url" content="${escapeHTML(wishLink)}"><meta property="og:image" content="${escapeHTML(imageLink)}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${escapeHTML(title)} An illustrated bear carries a golden star into 2027."><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${escapeHTML(title)}"><meta name="twitter:description" content="${escapeHTML(description)}"><meta name="twitter:image" content="${escapeHTML(imageLink)}"><link rel="canonical" href="${escapeHTML(wishLink)}">`;
    const length = Array.from(wish.to).length;
    const nameClass = length > 35 ? ' very-long-name' : length > 14 ? ' long-name' : '';
    const displayedName = wish.to ? `${wish.to}${/[.!?…。！？]$/u.test(wish.to) ? '' : '.'}` : 'dear you.';
    let html = template
      .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHTML(title)}</title>${metadata}`)
      .replace('href="styles.css"', 'href="/styles.css"')
      .replace('src="app.mjs"', `src="/${personal ? 'recipient' : 'app'}.mjs"`)
      .replace('<body>', personal ? '<body class="recipient-page">' : `<body data-site-mode="${studio ? 'creator' : 'public'}">`)
      .replace(/<span id="recipient" class="recipient">[\s\S]*?<\/span>/, () => `<span id="recipient" class="recipient${nameClass}">${escapeHTML(displayedName)}</span>`)
      .replace('<p id="sender" class="sender" hidden></p>', () => `<p id="sender" class="sender"${wish.from ? '' : ' hidden'}>${wish.from ? `From ${escapeHTML(wish.from)}` : ''}</p>`);
    if (personal) {
      html = html.replace(/<a class="skip-link"[\s\S]*?<\/a>/, '')
        .replace(/<a class="wordmark"[^>]*>([\s\S]*?)<\/a>/, '<span class="wordmark">$1</span>')
        .replace(/<a class="mobile-personalize"[\s\S]*?<\/a>/, '')
        .replace(/<section class="personalize"[\s\S]*?<\/section>/, '')
        .replace(/<dialog[\s\S]*?<\/dialog>/, '')
        .replace(/<noscript>[\s\S]*?<\/noscript>/, '')
        .replace(/<button id="celebrate"[\s\S]*?<\/button>/, '');
    } else if (studio) {
      html = html.replace('</header>', '<form class="logout-form" method="post" action="/logout"><button type="submit">Sign out ↗</button></form></header>');
    }
    return html;
  }
  function imageReply(wish, request) {
    if (request.method === 'HEAD') return reply(null, 200, { 'Content-Type': 'image/png' });
    const key = JSON.stringify([wish.to, wish.from]);
    let png = imageCache.get(key);
    if (!png) {
      png = renderWishImage(wish, illustration);
      if (imageCache.size >= 64) imageCache.delete(imageCache.keys().next().value);
      imageCache.set(key, png);
    }
    return reply(png, 200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
  }
  return async function handle(request) {
    const url = new URL(request.url);
    const method = request.method;
    const read = ['GET', 'HEAD'].includes(method);
    try {
      if (url.pathname === '/styles.css' && read) return reply(method === 'HEAD' ? null : files.get('/styles.css'), 200, { 'Content-Type': 'text/css; charset=utf-8' });
      if (mode === 'recipient') {
        if (!read) return reply('Not found', 404);
        if (['/app.mjs', '/wish.mjs', '/recipient.mjs'].includes(url.pathname)) return reply(method === 'HEAD' ? null : files.get(url.pathname), 200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        const path = url.pathname === '/og/r2.png' ? '/og.png' : url.pathname.replace(/^\/og\/r2\//, '/og/');
        if (['/', '/index.html', '/og.png'].includes(path)) {
          const wish = readCard(url.search);
          if (wish.error) return reply(method === 'HEAD' ? null : unavailablePage(), 400);
          return path === '/og.png' ? imageReply(wish, request) : reply(method === 'HEAD' ? null : cardHTML(wish));
        }
        const route = path.match(/^\/(w|og)\/(v2\/)?([A-Za-z0-9_-]{43})(\/|\.png)$/);
        const legacy = !route?.[2];
        const old = legacy ? readWish(url.search) : null;
        const wish = legacy ? { to: old.name, from: '', error: old.error } : readCard(url.search);
        if (!route || wish.error || !wish.to || (!legacy && !wish.from) || !validSignature(wish, route[3], signingSecret, legacy)) return reply(read ? (method === 'HEAD' ? null : unavailablePage()) : 'Not found', 404);
        if (route[1] === 'og' && route[4] === '.png') return imageReply(wish, request);
        if (route[1] !== 'w' || route[4] !== '/') return reply('Not found', 404);
        return reply(method === 'HEAD' ? null : cardHTML(wish, { personal: true, token: route[3], legacy }));
      }

      if (!read && request.headers.get('origin') !== creatorBase) return reply('Origin not allowed', 403);
      if (url.pathname === '/auth/callback' && auth.mode !== 'oidc') return reply('Not found', 404);
      if (url.pathname === '/auth/login' && auth.mode === 'password') {
        if (read) return reply(method === 'HEAD' ? null : loginPage(brandStar));
        if (method !== 'POST') return reply('Method not allowed', 405);
        if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') return reply('Invalid content type', 415);
        const form = new URLSearchParams(await bodyText(request));
        if (form.getAll('username').length !== 1 || form.getAll('password').length !== 1 || [...form.keys()].some(key => !['username', 'password'].includes(key))) return reply(loginPage(brandStar, 'Enter your username and password.'), 400);
        const result = await auth.login(form.get('username'), form.get('password'));
        if (result.cookie) return reply(null, 303, { Location: '/', 'Set-Cookie': result.cookie });
        return reply(loginPage(brandStar, result.status === 429 ? 'Too many sign-in attempts. Please wait a minute.' : 'Username or password was not accepted.'), result.status, result.retryAfter ? { 'Retry-After': String(result.retryAfter) } : {});
      }
      if (url.pathname === '/auth/login' && method === 'GET' && auth.mode === 'oidc') {
        try {
          const start = await auth.start();
          return reply(null, 303, { Location: start.location, 'Set-Cookie': start.cookie });
        } catch (error) {
          console.error('OIDC sign-in unavailable:', error.code || error.name);
          return reply(loginPage(brandStar, 'Owner sign-in is temporarily unavailable. Please check the provider configuration.', auth.mode), 503);
        }
      }
      if (url.pathname === '/auth/callback' && method === 'GET') {
        try {
          const session = await auth.finish(request);
          const response = reply(null, 303, { Location: '/', 'Set-Cookie': session });
          response.headers.append('Set-Cookie', auth.clearTransaction());
          return response;
        } catch (error) {
          console.error('OIDC sign-in rejected:', error.code || error.name);
          return reply(loginPage(brandStar, 'Sign-in could not be verified for an allowed owner. Please start again with your owner account.', auth.mode), 403, { 'Set-Cookie': auth.clearTransaction() });
        }
      }
      if (!(await auth.authenticated(request))) {
        if (url.pathname.startsWith('/api/')) return reply(JSON.stringify({ error: 'Please sign in to your studio again.' }), 401, { 'Content-Type': 'application/json' });
        return reply(method === 'HEAD' ? null : loginPage(brandStar, '', auth.mode), 401);
      }
      if (url.pathname === '/logout' && method === 'POST') return reply(null, 303, { Location: '/', 'Set-Cookie': auth.logout() });
      if (url.pathname === '/api/wishes' && method === 'POST') {
        let data;
        try { data = JSON.parse(await bodyText(request)); } catch (error) { if (error instanceof RangeError) throw error; return reply('Invalid request', 400); }
        const wish = validateCard(data);
        if (wish.error) return reply(JSON.stringify({ error: wish.error }), 400, { 'Content-Type': 'application/json' });
        return reply(JSON.stringify({ url: cardURL(`${publicBase}/w/v2/${signature(wish, signingSecret)}/`, wish) }), 200, { 'Content-Type': 'application/json' });
      }
      if (!read) return reply('Method not allowed', 405);
      if (files.has(url.pathname) && url.pathname !== '/recipient.mjs') return reply(method === 'HEAD' ? null : files.get(url.pathname), 200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      if (['/', '/index.html'].includes(url.pathname)) {
        const wish = readCard(url.search);
        return reply(method === 'HEAD' ? null : cardHTML(wish, { studio: true }));
      }
      return reply('Not found', 404);
    } catch (error) {
      if (error instanceof RangeError) return reply('Request too large', 413);
      console.error('Wish request failed:', error.name);
      return reply('A little hiccup. Please try your wish again.', 500);
    }
  };
}

export function serve(handler, port, host = '127.0.0.1') {
  return createServer(async (req, res) => {
    try {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
      const request = new Request(new URL(req.url, `http://${host}:${port}`), { method: req.method, headers, ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: Readable.toWeb(req), duplex: 'half' }) });
      const response = await handler(request);
      const outgoing = Object.fromEntries(response.headers);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) outgoing['set-cookie'] = cookies;
      res.writeHead(response.status, outgoing);
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch { res.writeHead(500); res.end('Something went wrong.'); }
  }).listen(port, host);
}
export function environmentConfig(env = process.env) {
  const config = { mode: env.SITE_MODE, signingSecret: env.SIGNING_SECRET, creatorOrigin: env.CREATOR_ORIGIN, publicOrigin: env.PUBLIC_ORIGIN };
  if (env.SITE_MODE !== 'creator') return config;
  Object.assign(config, { authMode: env.CREATOR_AUTH_MODE || 'password', username: env.CREATOR_USERNAME, password: env.CREATOR_PASSWORD, authSecret: env.AUTH_SECRET });
  // OIDC is explicit opt-in. Stale, partial or malformed OIDC settings cannot
  // affect password deployments (or the public app).
  if (config.authMode === 'oidc') Object.assign(config, { issuer: env.OIDC_ISSUER, clientId: env.OIDC_CLIENT_ID, clientSecret: env.OIDC_CLIENT_SECRET, ownerSubjects: env.OIDC_OWNER_SUBJECTS ? JSON.parse(env.OIDC_OWNER_SUBJECTS) : [] });
  return config;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const port = Number(process.env.PORT || 4173);
  serve(await createHandler(environmentConfig()), port, process.env.HOST || '127.0.0.1');
  console.log(`Little wishes ${process.env.SITE_MODE} listening on port ${port}`);
}
