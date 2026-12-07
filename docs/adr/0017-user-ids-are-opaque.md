# User IDs are opaque

A user's `_id` used to be their login, made from their email or their single sign-on `preferred_username`. It is stored in every record a user creates and appears in URLs, logs, metrics and API responses, so it gave away who the user was wherever it went. We make it opaque: a new account gets `_id` = 10 random lowercase hex characters (`sid()`, the same form as Project and Team IDs). People are shown by a display `name` they can change (#591), and they sign in by email or single sign-on, never by `_id`.

Existing users are moved by Mongo migration `000018_opaque_user_ids`. It gives each user a new `_id`, rewrites every stored reference to it (`createdBy`, `updatedBy`, `launchedBy`, `teams.members`, `chatMessages.from`, `settings.updatedBy`) and keeps the old login in `legacyId`. The `down` migration restores the logins from `legacyId`. A Mongo migration cannot reach Redis, so `deploys resync` runs after every `migrations mongo apply` and copies each stored Deploy's owner onto its live copy.

We considered:

- **Renaming logins in place** (keeping `_id` a human-chosen handle that users can change). It keeps the identifying value in every record, and a rename would have to rewrite them all again.
- **A sequential number.** It reveals how many users there are and is easy to guess.
- **UUID v7.** It contains the creation time; `sid()` matches the rest of the IDs.
- **Rewriting Deploy prefixes to the new IDs.** It would be fully anonymous, but it would break every Deploy URL, MCP endpoint and external client config that exists.

## Consequences

- A non-admin's Deploy prefix is no longer their `_id`. It is their own `prefix` (unique). Migrated users keep their old login, so their URLs keep working but still show it; new users get their `_id`. Changing one's own prefix is left for later. ADR 0022 makes a prefix matter only when claiming a new address: a Deploy belongs to its Project.
- Tokens issued before the migration name the old login. For a grace period after the production deploy `resolve-user` also looked a token's ID up as `legacyId`. Migration `000019_drop_users_legacy_id` (#593) then removes `legacyId`, its index and that fallback, so such tokens stop working and their owners regenerate them. From then on `000018` cannot be rolled back, because its `down` needs `legacyId`. Hashes left at `user:<old login>:api-token` are never read again and expire with their TTL.
- Redis copies of launches that were running during the migration keep the old IDs until they finish or expire (7 days). ClickHouse rows keep the old login in `launchedBy` until their TTL (at most 90 days), so the Grafana `launchedBy` filter shows both kinds for a while.
- Since nothing identifying is in the ID, it may appear in URLs, logs and metrics. Responses to other users carry only `{ _id, name }`, looked up on read (`withUserNames`), never the email.
