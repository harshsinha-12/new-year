# Little wishes · 2027

The original bear postcard, paper styling and small animations, with two distinct sharing flows. Node 22+, no frontend build step or app passwords.

## Preview locally

```sh
npm ci
npm run dev
```

- Public composer: **http://127.0.0.1:4174**
- Owner studio: **http://127.0.0.1:4173**
- Local mock identity provider: **http://127.0.0.1:4175**

For Orchestrator's Browser panel, open `ao preview http://127.0.0.1:4174`.

The dev command starts all three loopback-only services. At studio sign-in, choose **Continue as local test owner**. The other fixture identities demonstrate rejection of a visitor or an unverified account. These are test fixtures, not the owner's real identity. No real emails, provider accounts, or live configuration are used. The production server does not import the mock provider, and `npm run dev` refuses to run in production.

Ctrl+C stops all three services. Temporary dev secrets mean personal links and sessions expire on restart; ordinary public links remain usable. Local URLs only work on this computer.

## The two flows

**Public:** Anyone enters To and From, presses Enter or Make a wish, then uses Copy wish link immediately beside those fields. A link such as `/?to=Harsh&from=Santosh` shows both names and retains the composer, so visitors can make their own wish. There is no login or sign-out on the public site. Ordinary public links do not claim verified authorship.

**Personal:** Only a verified, explicitly allowed owner can access the studio and its issuing API. Make a wish creates a signed link such as `/w/v2/<signature>/?to=Santosh&from=Harsh`. Copy sits in the same form area. That destination opens without login and contains only the greeting, illustration, passive motion and footer attribution. There are no fields, copy controls, creation buttons, or studio navigation. The footer credit links to https://www.harshsinha.dev/.

Names support spaces, Unicode, emoji, punctuation and literal plus signs, up to 80 Unicode code points per field. Editing either field updates the draft preview and disables Copy until Make a wish commits a fresh link. Pending issuance responses cannot replace a newer draft. Back, Forward, reload and copied public URLs restore both names. A reopened studio draft must be made again to obtain its personal link. Clipboard failure opens a keyboard-accessible manual-copy dialog. Reduced motion disables all animation and confetti, including when changed while the page is open.

## Owner authentication and sessions

The studio uses the established [`openid-client`](https://github.com/panva/openid-client) library for an OIDC authorization-code flow with PKCE S256, state and nonce. It validates the discovered issuer, audience, expiry, ID-token signature against the provider's JWKS, and `email_verified: true`, then requires the exact provider `sub` in `OIDC_OWNER_SUBJECTS`. Names, email text, a hidden route, URL parameters and unsigned cookies never authorize creation.

Use a provider-hosted existing-account sign-in (for example Google OIDC), or an OIDC provider configured for passwordless sign-in. The app has no password field or password endpoint. The provider controls its own login experience. No provider is configured for you, and no actual owner identity is guessed or prefilled.

Sessions and ten-minute login transactions are encrypted authenticated JWT cookies using [`jose`](https://github.com/panva/jose) (`dir` / `A256GCM`), with separate audiences. Sessions last eight hours, survive process restarts with the same `AUTH_SECRET`, and work across function/container instances. They contain only the verified subject/issuer, not provider access or refresh tokens. Cookies are HttpOnly, SameSite Lax, and Secure with a `__Host-` prefix on HTTPS. Mutation endpoints require the exact configured creator Origin. Callback URLs are built from configuration, not untrusted Host or forwarded headers.

Sign out clears this browser's studio cookie; it does not sign out the identity provider or revoke an already copied session cookie. Remove an owner from the allowlist or rotate `AUTH_SECRET` to revoke access across instances. No process-memory session store or sticky routing is required. HTTP OIDC is accepted only between loopback endpoints outside production for the test provider. Real deployments require HTTPS.

## Two-role Vercel Container configuration

The same Dockerfile and `npm start` entrypoint serve both existing deployment roles. Keep the current two services and configure them as follows; no live settings or deployments have been changed.

| Setting | Creator: new-year-creator.vercel.app | Public: new-year-eight-tan.vercel.app |
| --- | --- | --- |
| `SITE_MODE` | `creator` | `recipient` (now composer + personal viewer) |
| `PUBLIC_ORIGIN` | `https://new-year-eight-tan.vercel.app` | Same |
| `CREATOR_ORIGIN` | `https://new-year-creator.vercel.app` | Unneeded |
| `SIGNING_SECRET` | Existing persistent secret, at least 32 characters | Same existing secret |
| `AUTH_SECRET` | Separate persistent random secret, at least 32 characters | Unneeded |
| `OIDC_ISSUER` | Actual provider issuer URL, exact including trailing slash if required | Unneeded |
| `OIDC_CLIENT_ID` | Provider's confidential web client ID | Unneeded |
| `OIDC_CLIENT_SECRET` | Provider's client secret | Unneeded |
| `OIDC_OWNER_SUBJECTS` | JSON array of actual verified owner subject IDs for that issuer | Unneeded |
| `HOST`, `PORT` | `0.0.0.0`, platform's assigned port | Same |

Remove `CREATOR_PASSWORD`; it is no longer read. `.env.example` lists the new configuration without secrets. Generate `AUTH_SECRET` separately, for example `openssl rand -base64 48`; never reuse `SIGNING_SECRET`. A missing/invalid role, secret or owner auth configuration fails closed at startup. Provider outages or misconfiguration at sign-in return a friendly 503 and do not authorize access.

Actual owner setup still required, by the account owner:

1. Select an OIDC provider and create/configure its confidential web client. Use provider-hosted existing-account or passwordless authentication. This code expects `client_secret_post` token authentication and a signed ID token with `email_verified: true`.
2. Register exactly **https://new-year-creator.vercel.app/auth/callback** as its redirect URI, and enable the `openid email` scopes.
3. Obtain the intended owner's verified provider subject ID from that provider's trusted account/administration tools. Configure the exact issuer and `OIDC_OWNER_SUBJECTS` JSON allowlist. Do not use a guessed name or email in place of the subject. There is no automatic first-user enrollment.
4. Set the variables above, preserve the existing signing secret, deploy only after authorization, then verify the real provider login and social-platform previews. No email or live account setup was performed locally.

The previous creator 500 has no verified root cause. This change removes the old password requirement and memory sessions, and documents all required configuration, but it is **not evidence that the deployed creator is fixed**. Check startup logs/configuration and real provider login after a separately authorized deployment. The Dockerfile includes multilingual Noto fonts and copies the production auth module; dev fixtures are excluded from the image. Docker build/run verification requires a running local Docker engine. The handler and session design can also be adapted to Vercel functions without a shared session database; this repository retains its existing Node HTTP Container entrypoint.

## Signed-link compatibility and social previews

Node's standard `crypto` HMAC-SHA-256 signs a versioned, unambiguous payload containing both To and From. Altering either name invalidates a personal link and its image. The original `/w/<signature>/?Name` and `/og/<signature>.png?Name` routes still verify the original v1 payload, without inventing a missing sender. **Preserve `SIGNING_SECRET` to keep those links working.** Rotating it invalidates all old personal links. Signed links remain bearer links and can be forwarded.

Both public and signed personal links return server-rendered To/From greetings, canonical URLs, Open Graph and Twitter metadata before JavaScript. Their image routes return real **1200 × 630 PNGs** with both names and the original illustration. Images wrap long names without cutting graphemes. The container supplies Noto fonts; exact multilingual glyph coverage still depends on available fonts. Messaging-platform cache/fetch behavior requires live post-deployment verification and is not proven by local PNG tests.

## Verification

```sh
npm test
npm run test:browser
```

Browser tests use installed Google Chrome in fresh isolated profiles, not your signed-in Chrome profile. Install Chrome first if unavailable. The browser suite starts/stops its own dev server if one is not already running. If you start `npm run dev` yourself, stop it yourself afterward. Results/screenshots go to the system temp directory, outside the repository.

Targeted tests cover real mock-provider code/PKCE/JWKS exchange, non-owner and unverified rejection, state/nonce/issuer/audience/signature checks, session expiry/tampering/instance independence/logout, same-origin checks, public/API isolation, changes to either signed name, v1 links, escaping, PNG dimensions and both names in SVG/metadata. Desktop and mobile acceptance tests make/copy a public link and create a second wish from it, then authenticate a studio owner, make/copy a personal link and open it in a fresh signed-out context without creator controls. Additional checks exercise keyboard input, Unicode, history, clipboard fallback, long names, footer focus and reduced motion.
