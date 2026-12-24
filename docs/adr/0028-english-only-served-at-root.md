# The app is English-only and served at "/"

Piper had been built with `ng build --localize` for several languages, each under its own prefix (`/en/`, `/ru/`, `/de/`, …). Only English was left (#954), yet the app still sat under `/en/` because `--localize` writes each locale into its own folder (`dist/en/`), and the server redirected every other path there (epic #959).

The app is English-only and served at "/" (#955):

- **Build**: `ng build` without `--localize` writes `index.html` and its files straight into `frontend/dist/` (`FRONTEND_ROOT`), with base href `/`. `angular.json` has no `i18n` block. `@angular/localize` is gone too (#956): text in templates and code is plain English, with no `$localize` or `i18n` attributes, and the frontend lint rejects both.
- **Server** (`backend/server.ts`): the built files are served from the root (`api/frontend-assets.ts`), and a missing file in one of the build's folders, the root included, answers 404 (#953). Every other `GET` answers the app's `index.html` with `PRERENDER` (`api/frontend-app.ts`), not cached. That includes the stored `launch.url` values (`${BASE_URL}/launches/<id>`). Paths whose first segment belongs to another service or to the server itself (`api`, `oauth`, `socket.io`, `mcp`, `storage`, `xyz`, `nocodb`, `livez`, `readyz`, `health`, `metrics`) answer a plain 404 instead, so a missing API route never answers HTML.
- **Old links**: `/en`, `/en/…` and the other old locale prefixes (`api/legacy-locales.ts`, any case) answer **301** to the same path without the prefix, query kept: `/en/projects?x=1` → `/projects?x=1`, `/ru` → `/`, on the `BASE_URL` origin so the target can never name another host. These redirects stay for good: links, bookmarks and e-mails with the old prefix keep working.
- **Single sign-on** sends the browser to `/login?error=<code>` and `/projects?sso=<result>` (amends ADR 0014).
- **Localized Text** (`en=…;ru=…`) is no longer read (#958). `localized-text migrate` rewrites stored Projects, Nodes, Node Packages, tag colours, Drafts and Deploys to plain English: the `en` value, else the first value that is not empty. The v1 import converts what it brings in. The parser serves only these two (`backend/packages/localized-text`); a Localized Text arriving any other way is stored and shown as typed.

We considered keeping `/en/` and only dropping the other locales. The prefix carried no meaning any more, made every URL longer, and needed the redirect from "/" and the frontend route that dropped the prefix again for the dev server, which always served the app at "/".

## Consequences

- Launches, artefacts and Pipeline Snapshots are history and are not rewritten: those made before the migration show their Localized Text raw until they expire.
- An installation with older data runs `localized-text migrate --apply` before it upgrades to the version without the parser (#1102).
- A 301 is cached by browsers without an expiry: the redirects can't be taken back, and no app route may start with one of the old locale codes.
- No app route may have a first segment that is reserved above, and a route that looks like a file (`/x.js`) only reaches the app outside the build's folders, so not at the root.
- The previous build's `/en/…` chunks are gone after the deploy: a tab opened before it fails to load a lazy chunk (`/en/chunk-…` → 301 → 404) and reloads once (#953).
