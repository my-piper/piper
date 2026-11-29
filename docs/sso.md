# Single sign-on (OIDC)

Piper signs users in through any OpenID Connect provider; the team uses
Authentik. Password login works next to it, and admins can turn either off.
The design is in #204; the settings are in ADR 0014.

## How it works

- The `oauth` process serves `GET /oauth/oidc` and `/oauth/oidc/callback`
  (routes in `backend/api/oauth/oidc`, the client in
  `backend/packages/oauth/oidc`). While SSO is off, both send the browser
  to `/en/login?error=sso_disabled`. It uses
  `openid-client`: issuer discovery, authorization code with PKCE, and a
  `state` and `nonce` kept single-use in Redis. The `state` is also set as an
  HttpOnly `oidc_state` cookie, and the callback only accepts the state from
  the browser that started the flow.
- The callback signs in (`backend/packages/users/oidc-sign-in.ts`):
  - a user with an identity `(oidc, issuer, sub)` is signed in, and the identity's
    email is refreshed (the Piper user's own email never changes);
  - otherwise the ID token must say `email_verified: true` (`sso_failed`
    if not);
  - an email that belongs to a Piper account with neither a password nor an
    identity, and not made by Google or Yandex sign-in (an admin created it
    for an SSO user), connects the identity to that account and signs in;
  - an email that belongs to any other Piper account is refused with
    `sso_account_exists`; that user signs in with the password and connects
    SSO from the profile;
  - otherwise a user is created, unless admins turned off "Create accounts
    on the first SSO sign-in" (`sso_no_account`). Its login comes from
    `preferred_username` (or the email's local part), without roles or a
    password.
- The browser gets the same Piper token as a password login. Errors redirect
  to `/en/login?error=<code>`.
- Who may sign in is decided by the provider (Authentik application
  bindings). Roles are assigned in Piper by an admin. Disabling a user in the
  provider does not end a Piper session that is already open.

An identity is matched on `(oidc, issuer, sub)`, with the issuer of the
settings: a subject is unique only within its provider. Changing the issuer
disconnects every identity of the old one. Those users connect SSO again from
their profile (linking replaces the old identity); users without a password
need an admin. The Settings page shows how many users that affects
(`lockout.ssoLinked`).

## Connecting an existing account

A user who signs in with a password connects SSO from the app:

1. The app calls `POST /api/me/identities/oidc/link`, which stores a
   single-use ticket for the user in Redis (5 minutes) and sets it as the
   HttpOnly cookie `oidc_link`.
2. The browser opens `/oauth/oidc?link`. The oauth process takes the ticket
   from the cookie only, never from the URL, so a link someone else sends
   can't bind the visitor's provider account to the sender's Piper account.
   It uses up the ticket and keeps the user in the flow's state.
3. After the provider, the callback binds `(oidc, issuer, sub)` to that user and
   redirects to `/en/projects?sso=linked`, or `/en/projects?sso=<error>`:
   - `sso_linked_elsewhere`: the provider account is connected to another
     Piper user;
   - `sso_already_connected`: the user has another account of this provider
     connected; disconnect it first;
   - `sso_failed`: anything else, such as an expired ticket.

The user proved owning both accounts, so the emails may differ and need not
be verified. `DELETE /api/me/identities/oidc` disconnects, unless it is the
user's only way to sign in; a user without a password sets one first
(`POST /api/me/change-password` asks for no current password). While
password login is off, neither is allowed. While SSO is off, the link
endpoint is refused; connected identities stay.

## Configuration

Admins configure sign-in on the Settings page (`GET`/`PUT
/api/settings/auth`, see `docs/backend-http-contracts.md`). The settings live
in MongoDB and reach every process within moments, without a restart.

| Setting                    | Meaning                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Password login             | Login, signup, changing a password and disconnecting SSO                                                            |
| Self-signup                | Works only while password login is on                                                                               |
| SSO                        | Shows the sign-in button and serves `/oauth/oidc`                                                                   |
| Issuer                     | Issuer URL; discovery reads `<issuer>/.well-known/openid-configuration`. Plain HTTP is accepted on `localhost` only |
| Client ID, client secret   | Confidential client credentials; the secret is stored encrypted and never shown again                               |
| Label                      | Button text: "Sign in with {label}" (default `SSO`)                                                                 |
| Create accounts on sign-in | Off: an unknown SSO user gets `sso_no_account`; admins create the accounts                                          |

"Test connection" runs discovery on the issuer and client without saving.
Saving refuses to turn both methods off, to turn password login off while
the acting admin has no connected SSO identity, and to turn SSO on, or change
the issuer or client, while discovery fails. The page warns how many users a
switch-off would lock out.

`BASE_URL` gives the redirect URI: `${BASE_URL}/oauth/oidc/callback`.

An admin who locked everyone out turns password login back on from the
server:

```shell
npm run cli -- settings auth --password on
```

Installations that configured SSO through `OIDC_*` and `ALLOW_SIGNUP` before
keep it: the first process that finds no stored settings writes them from
these variables, and gives identities linked before then the issuer
`OIDC_ISSUER`. Remove the variables afterwards.

## Authentik in production

1. **Provider**: Applications → Providers → OAuth2/OpenID Provider.
   - Client type: confidential. Copy the client ID and secret into the
     Settings page.
   - Redirect URI (strict): `${BASE_URL}/oauth/oidc/callback`.
   - Scopes: `openid`, `profile` and an email mapping that returns
     `email_verified: true` for emails you trust. Authentik's default email
     mapping always returns `false`, and Piper then refuses to create
     accounts. `tools/compose/authentik/piper.yaml` has such a mapping.
   - Signing key: any RSA certificate (the default self-signed one works).
2. **Application** with this provider; its slug is in the issuer:
   `https://<authentik>/application/o/<slug>/`.
3. **Bindings** on the application decide who may sign in to Piper (for
   example, a group binding). Without bindings every Authentik user can.

## Local development

`make up-sso` starts the usual infrastructure plus Authentik
(`tools/compose`, profile `sso`) on `http://localhost:9080`. The blueprint
`tools/compose/authentik/piper.yaml` creates the provider, application and
email mapping, and the test user `jane` / `piper-local-password`. The admin
is `akadmin` with the same password.

On the Settings page, turn SSO on with the issuer
`http://localhost:9080/application/o/piper/`, the client `piper-local` and
the secret `piper-local-secret`, run the `oauth` process (`make run-oauth`)
and open `http://localhost/oauth/oidc`. The first start of Authentik takes about a
minute.
