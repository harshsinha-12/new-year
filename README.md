# Little wishes · 2027

An original illustrated New Year postcard, with a private wish studio and a separate public recipient site. One runtime dependency renders personalized Open Graph PNGs. No UI framework, build step, tracking, or audio.

## Run locally

Requires Node 22 or newer.

```sh
npm ci
npm run dev
```

- **Creator:** `http://127.0.0.1:4173`, local-only password `local-wishes-only` (override with `CREATOR_PASSWORD`).
- **Recipient:** `http://127.0.0.1:4174`, only valid signed links display a wish.
- In Orchestrator, `ao preview http://127.0.0.1:4173` opens the creator in the Browser panel.

Sign in, submit a name using Enter or the button, then copy the wish link. The creator URL becomes `?Harsh`. The copied public URL is `/w/<signature>/?Harsh`: its entire query remains a bare encoded name, with the authorization signature in the path. Recipients receive the postcard without the studio, editor, copy button, or link-creation API.

The dev process generates a temporary signing secret. Local public links stop working after it restarts. Production uses a persistent shared secret so restarting does not invalidate sent wishes. Loopback URLs work only on this computer; no live deployment is included.

The original dependency-free visual demo is still available using `ao preview index.html`. It supports bare `?Name` links but **does not provide the private/public separation or server-generated social previews**. Use the Node services for the complete experience.

## Two deployment roles

Run the same code or Docker image as two Node services, with separate hostnames. The Dockerfile includes Noto fonts for multilingual Open Graph images. No Docker image has been built or published as part of this local implementation.

| Environment | Private creator | Public recipient |
| --- | --- | --- |
| `SITE_MODE` | `creator` | `recipient` |
| `SIGNING_SECRET` | Same persistent random secret, at least 32 characters | Same secret |
| `CREATOR_PASSWORD` | Your unique password, at least 12 characters | Not needed |
| `CREATOR_ORIGIN` | Creator HTTPS origin | Not needed |
| `PUBLIC_ORIGIN` | Recipient HTTPS origin | Recipient HTTPS origin |
| `HOST` | `0.0.0.0` behind your hosting proxy | `0.0.0.0` behind your hosting proxy |
| `PORT` | Hosting provider's port | Hosting provider's port |

Use `npm start` for either role. `.env.example` shows the configuration names; Node can load your local file with `node --env-file=.env server.mjs`. Keep actual secrets outside Git. Generate the signing secret using a standard random-secret generator. Non-local origins require HTTPS. A missing role, password, or signing secret fails closed.

The creator uses HTTP-only, SameSite Strict session cookies, Secure on HTTPS, same-origin POST checks, and login rate limiting. Sessions live in process memory for eight hours and disappear on restart; use a single creator process or sticky routing. The recipient role never serves the composer code or issues links. Public wish and image requests verify HMAC-SHA-256 signatures using Node's standard crypto library. Changing the recipient invalidates the link. Rotating the signing secret invalidates all existing links. Signed links are bearer links: recipients can still forward them or screenshot their postcard.

## Open Graph previews

Each valid public link returns server-rendered HTML with its recipient, title, canonical URL, Open Graph metadata, and Twitter large-image metadata before JavaScript runs. The signed image route returns an actual **1200 × 630 PNG** of the personalized illustrated wish. It needs no login. Images are generated locally on the recipient service, with no external image-generation or rendering service.

Messaging-platform fetches and cached preview appearance can only be verified after a separately authorized public deployment. Localhost cannot be reached by those crawlers. PNG rendering uses system fonts; the provided container includes multilingual Noto families.

## Names, accessibility, and motion

Names support spaces, Unicode, emoji, and punctuation up to 80 Unicode code points. Literal `+` stays a plus. Malformed encoding falls back safely; invalid public links show a friendly unavailable page. All user text is inserted as text or escaped HTML/SVG. Back, Forward, reload, and direct creator links restore the editor and greeting.

The studio has visible keyboard focus, semantic form controls, live feedback, a mobile jump link, and native-dialog manual copy fallback when clipboard access fails. The public greeting works without JavaScript; JavaScript adds only the optional sparkle button. Reduced motion disables animation and confetti in both roles, including when the setting changes while the page is open.

## Verification

```sh
npm test
```

Tests cover name encoding, Unicode and malformed queries, authentication, origin checks, rate limits, session expiry/logout, signed-link behavior, public role isolation, escaped metadata, request limits, and real PNG dimensions. Browser checks cover desktop/mobile layouts, Enter submission, editing, direct/reloaded links, history, copied-link feedback and fallback, recipient-only controls, and the generated preview image.
