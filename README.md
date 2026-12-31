# Little wishes · 2027

The original bear postcard, paper styling and small animations, with two distinct sharing flows. Node 22+, no frontend build step. The owner studio supports a single username/password without an identity provider.

## Preview locally

```sh
npm ci
npm run dev
```

- Public composer: **http://127.0.0.1:4174**
- Owner studio: **http://127.0.0.1:4173**

For Orchestrator's Browser panel, open `ao preview http://127.0.0.1:4174`.

The dev command starts two loopback-only services. Use the **local test-only** username `local-test-owner` and password `local-test-password-only-2027`. These fixtures never belong in production settings. No provider or live configuration is used. The production server does not import test fixtures, and `npm run dev` refuses to run in production.

Ctrl+C stops both services. Temporary dev secrets mean personal links and sessions expire on restart; ordinary public links remain usable. Local URLs only work on this computer.

## The two flows

**Public:** Anyone enters To and From, presses Enter or Make a wish, then uses Copy wish link immediately beside those fields. A link such as `/?to=Harsh&from=Santosh` shows both names and retains the composer, so visitors can make their own wish. There is no login or sign-out on the public site. Ordinary public links do not claim verified authorship.

**Personal:** Only the authenticated owner can access the studio and its issuing API. Make a wish creates a signed link such as `/w/v2/<signature>/?to=Santosh&from=Harsh`. Copy sits in the same form area. That destination opens without login and contains only the greeting, illustration, passive motion and footer attribution. There are no fields, copy controls, creation buttons, or studio navigation. The footer credit links to https://www.harshsinha.dev/.

Names support spaces, Unicode, emoji, punctuation and literal plus signs, up to 80 Unicode code points per field. Editing either field updates the draft preview and disables Copy until Make a wish commits a fresh link. Pending issuance responses cannot replace a newer draft. Back, Forward, reload and copied public URLs restore both names. A reopened studio draft must be made again to obtain its personal link. Clipboard failure opens a keyboard-accessible manual-copy dialog. Reduced motion disables all animation and confetti, including when changed while the page is open.

## Owner authentication and sessions

The default mode is **password**. Set `CREATOR_USERNAME`, secret-only `CREATOR_PASSWORD`, and a separate `AUTH_SECRET` on the creator service. There is no registration, password reset endpoint, database or real OIDC provider requirement. Passwords must have at least 16 characters and at most 1024 UTF-8 bytes; usernames must be nonempty, at most 128 UTF-8 bytes, without surrounding whitespace or control characters. Missing/invalid settings fail closed at startup, without revealing values. The password is never sent to the browser or logged. Use HTTPS and store the password only as a sensitive/secret Vercel environment value.

Node's standard asynchronous **scrypt** derives the configured password verifier at startup and checks submitted passwords with the same memory-hard KDF. Username digests and password verifiers are compared with constant-time comparisons, including performing password verification for an incorrect username. Inputs and request bodies are bounded (4 KiB total body); duplicate/unknown login fields are rejected. One generic error covers wrong credentials. Only same-origin form POSTs can sign in, sign out or issue wishes. There are no credentials in URLs.

Password verification admits at most **10 attempts per rolling minute and two concurrent verifications per instance**, returning `429` and `Retry-After: 60` on saturation. It has no per-IP map, untrusted forwarded-IP dependence or unbounded queue. This is a bounded local guard, **not a distributed rate limit**: Vercel instances and cold starts have independent budgets. For a global login limit, configure an edge/WAF rule on the creator's `POST /auth/login`. Use a strong unique password.

Sessions and OIDC ten-minute login transactions remain encrypted authenticated JWT cookies using [`jose`](https://github.com/panva/jose) (`dir` / `A256GCM`), with separate audiences and a fixed configured creator issuer. Sessions last eight hours, survive process restarts/cold starts with the same credentials and `AUTH_SECRET`, and work across instances without a session store. Cookies are HttpOnly, SameSite Lax, host-only, Path `/`, and Secure with a `__Host-` prefix on HTTPS. Mutation endpoints require the exact configured creator Origin. Origins and callback URLs come from configuration, never Host/forwarded headers. Keep creator and public on separate hosts in production.

Sign out clears this browser's cookie; it cannot revoke a copied session cookie. Change either configured password credential (username or password) or rotate `AUTH_SECRET` to invalidate password sessions across instances after rollout. Preserve `SIGNING_SECRET`: authentication changes do not affect signed postcards. All instances must receive the same new configuration. Password sessions do not authorize OIDC mode, and OIDC sessions do not authorize password mode.

### Explicit legacy OIDC support

`CREATOR_AUTH_MODE` defaults to `password`. **No automatic fallback or provider detection** occurs. Password mode ignores every `OIDC_*` variable, even partial or malformed stale values. To retain the previous provider flow, explicitly set `CREATOR_AUTH_MODE=oidc` and configure `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, and `OIDC_OWNER_SUBJECTS` (JSON array of exact verified provider subject IDs). Username/password variables are ignored in OIDC mode. Unknown modes fail closed. The public role ignores all creator authentication settings.

OIDC retains [`openid-client`](https://github.com/panva/openid-client) authorization-code/PKCE S256, state, nonce, issuer/audience/expiry/signature validation and `email_verified: true`, followed by the exact subject allowlist. Register `CREATOR_ORIGIN/auth/callback`, use `openid email`, `client_secret_post`, and a signed ID token. Only the local test suite uses a mock provider; production refuses HTTP providers. No automatic owner enrollment occurs. Existing OIDC sessions still work when explicitly selecting OIDC with unchanged settings; switching to password mode requires a fresh login.

## Two-role Vercel Container configuration

The same Dockerfile and `npm start` entrypoint serve both existing deployment roles. Keep the current services and their matching `SIGNING_SECRET`.

| Setting | Creator: new-year-creator.vercel.app | Public: new-year-eight-tan.vercel.app |
| --- | --- | --- |
| `SITE_MODE` | `creator` | `recipient` (composer + personal viewer) |
| `PUBLIC_ORIGIN` | `https://new-year-eight-tan.vercel.app` | Same |
| `CREATOR_ORIGIN` | `https://new-year-creator.vercel.app` | Unneeded |
| `SIGNING_SECRET` | **Preserve existing value**, at least 32 characters | **Preserve same existing value** |
| `CREATOR_AUTH_MODE` | `password` (also the default when absent) | Unneeded |
| `CREATOR_USERNAME` | Chosen owner username | Unneeded |
| `CREATOR_PASSWORD` | Strong unique secret, 16+ characters, at most 1024 UTF-8 bytes | Unneeded |
| `AUTH_SECRET` | Separate persistent random secret, at least 32 characters; different from password and signing secret | Unneeded |
| `HOST`, `PORT` | `0.0.0.0`, platform's assigned port | Same |

Production rollout after authorization:

1. Check the correct team, both existing projects, connected repository/production branch, and current production settings before writes. Never print secret values. The previously inspected creator had `CREATOR_PASSWORD`, but lacked `AUTH_SECRET` and OIDC settings, which makes the old OIDC-only version fail startup.
2. On the **creator only**, set `CREATOR_USERNAME`, preserve a usable existing secret-only `CREATOR_PASSWORD` (otherwise set one securely in Vercel), and generate a separate random `AUTH_SECRET` (for example using a cryptographic random source, stored directly without printing it). Set `CREATOR_AUTH_MODE=password` or leave it absent. Remove an existing explicit `oidc` mode when switching. Leave stale `OIDC_*` values alone if desired; they are ignored in password mode.
3. Preserve both projects' existing matching `SIGNING_SECRET`, origins and roles. No public authentication variables are needed. Do not rotate signing secrets during this rollout. The old password alone is insufficient: username and `AUTH_SECRET` must also exist when the new code starts. Env changes affect new deployments, not already running deployments.
4. Deploy the verified code to both existing projects after authorization. If merging main automatically deploys them, verify those deployments instead of creating duplicates. Configuration changes must precede the creator deployment. Verify production aliases point at the new code.
5. Check the live public To/From composer and adjacent Copy control, creator form loading without 500, wrong login rejection, valid owner login/issuance where credentials can be used safely, and a signed-out personal postcard with both names and no composer or creation CTA. Confirm an existing signed link still works with unchanged signing secret. Local tests alone do not prove deployment success.

`.env.example` contains names only. Never put production values in source, fixtures, logs or chat. Vercel's dashboard can store the password as a sensitive environment variable. This repository retains its Node HTTP Container entrypoint and production auth module; the stateless handler can also run in functions without a shared session database. The Dockerfile includes multilingual Noto fonts and excludes dev fixtures. Docker build/run verification requires a running local Docker engine.

## Signed-link compatibility and social previews

Node's standard `crypto` HMAC-SHA-256 signs a versioned, unambiguous payload containing both To and From. Altering either name invalidates a personal link and its image. The original `/w/<signature>/?Name` and `/og/<signature>.png?Name` routes still verify the original v1 payload, without inventing a missing sender. **Preserve `SIGNING_SECRET` to keep those links working.** Rotating it invalidates all old personal links. Signed links remain bearer links and can be forwarded.

Both public and signed personal links return server-rendered To/From greetings, canonical URLs, Open Graph and Twitter metadata before JavaScript. Their image routes return real **1200 × 630 PNGs** with both names and the original illustration. Images wrap long names without cutting graphemes. The container supplies Noto fonts; exact multilingual glyph coverage still depends on available fonts. Messaging-platform cache/fetch behavior requires live post-deployment verification and is not proven by local PNG tests.

## Verification

```sh
npm test
npm run test:browser
```

Browser tests use installed Google Chrome in fresh isolated profiles, not your signed-in Chrome profile. Install Chrome first if unavailable. The browser suite starts/stops its own dev server if one is not already running. If you start `npm run dev` yourself, stop it yourself afterward. Results/screenshots go to the system temp directory, outside the repository.

Targeted tests cover password login and wrong attempts, bounded/concurrent throttling, configuration isolation, credential rotation, and real mock-provider code/PKCE/JWKS exchange, non-owner and unverified rejection, state/nonce/issuer/audience/signature checks, session expiry/tampering/instance independence/logout, same-origin checks, public/API isolation, changes to either signed name, v1 links, escaping, PNG dimensions and both names in SVG/metadata. Desktop and mobile acceptance tests make/copy a public link and create a second wish from it, then sign in with the local test username/password, make/copy a personal link and open it in a fresh signed-out context without creator controls. Additional checks exercise keyboard input, Unicode, history, clipboard fallback, long names, footer focus and reduced motion.
