# Auth settings live in the database, not in env

Auth was configured only through env: `OIDC_*` in `consts/oidc.ts` and `ALLOW_SIGNUP` in `consts/ui.ts`. The `oauth` process mounted `/oidc` at boot, and password login was always on. Changing a provider, turning SSO on or closing password login meant editing the deployment and restarting every process, and nobody could close password login at all. We move these settings into MongoDB, where admins change them at runtime from the Settings page (#446, #447).

- The `auth` document of the `settings` collection is the only source. It holds `password`, `signup`, `sso` (`enabled`, `issuer`, `clientId`, `clientSecret`, `label`), `ssoCreateAccounts`, `updatedAt` and `updatedBy`. Without it the defaults apply: password on, signup off, SSO off, accounts created on the first SSO sign-in. `signup` works only while `password` is on.
- The client secret is encrypted with the Environment's key (`packages/environment/crypt-environment`) and is write-only: the API answers only whether it is set.
- Storage is reached through the settings service, `packages/settings/` (ADR 0013).
- Each process keeps the settings in memory. A change publishes `settings:changed` on Redis, and each subscribed process (`server`, `oauth`) drops its copy; a 30 s cache lifetime covers a lost message. No restart is needed.
- An OIDC identity is `(provider, issuer, subject)`, and only identities of the configured issuer sign in, link or count. A subject is unique only within its issuer, so once the issuer can change, matching on `(provider, subject)` alone would let a user of a new provider sign in to the account whose old identity has the same subject. The unique index of the users' identities covers the issuer too (migration `000013`). Identities without an issuer never match.
- The `/oidc` routes are always mounted and check the setting on every request. The discovered provider is cached per issuer and client, so a change of either discovers again.
- `PRERENDER` features (`password_auth`, `signup`, `oidc_auth`) and `oidcLabel` are built from the settings on each page request.

We considered keeping env as a fallback under the database and rejected it: two sources make it unclear which one is in force, and an admin's change could be undone by a redeploy.

## Consequences

- A change is refused when it would leave no way to sign in (both off), when it would turn password login off for an admin who has no linked OIDC identity, and when SSO is turned on, or its issuer or client changes, while discovery fails. Every change is logged with who made it; secret values are never logged.
- While password login is off, `/api/login`, `/api/signup`, `/api/signup/confirm`, `POST /api/me/change-password` and `DELETE /api/me/identities/oidc` are refused. Stored passwords and issued user and API tokens stay valid.
- While SSO is off, `/oauth/oidc` and its callback send the browser to `/login?error=sso_disabled` (`/en/login` before ADR 0028), and new link tickets are refused. Linked identities stay.
- An admin who is locked out runs `npm run cli -- settings auth --password on`, which skips the admin checks but still keeps one way to sign in.
- An installation that set `OIDC_*` or `ALLOW_SIGNUP` keeps its sign-in without any manual step: when a process loads the settings and no document exists, it builds one from these variables and inserts it only while it is still absent (a duplicate key from a concurrent process is ignored), then uses what is stored. A Mongo migration can't do this, because golang-migrate's JSON migrations read no env and can't encrypt the secret. The same step gives every identity without an issuer the old `OIDC_ISSUER`, before the insert and only where it is missing, so repeating it is harmless. This seed is the only reader of the variables; it goes away with them once every installation has started on this version.
- Changing the issuer disconnects every identity of the old one: those users link again from their profile, and a user without a password needs an admin. `GET /api/settings/auth` counts them (`lockout.ssoLinked`) so the page can warn, and counts identities that already match no issuer (`lockout.ssoStale`). Linking under the new issuer replaces the old identity. `/api/me` leaves such identities out, so the profile offers to connect again. Rolling back migration `000013` fails once a subject is linked under two issuers.
- Every process that may load the settings first (`server`, `oauth`, `sockets`) must have the same legacy variables at the upgrade: the first insert wins.
