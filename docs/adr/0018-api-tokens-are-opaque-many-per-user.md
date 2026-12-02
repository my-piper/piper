# API Tokens are opaque, many per user, kept in Mongo

A user used to have one API Token: a JWT of `{ _id }` whose bcrypt hash sat in Redis at `user:<id>:api-token` for 5 years. One token per user meant every script, CI job and MCP client shared it, so it could not be revoked for just one of them. Regenerating it also revoked nothing: bcrypt reads only the first 72 bytes, and all of a user's JWTs agree on those, so any token ever issued matched whichever hash was stored.

We make API Tokens opaque, named records (#599). A token is `pip_<id>_<secret>`: `<id>` is the record's `sid()` and `<secret>` 32 random bytes in base64url. The `apiTokens` Mongo collection keeps `{ _id, user, name, hash, createdAt, expiresAt, lastUsedAt }`, where `hash` is the token's SHA-256. A request's token is looked up by `<id>`, compared in constant time, and refused once it has expired. The owner lists, creates and revokes tokens at `/api/me/api-tokens`; the secret is in the create response only. A token carries its user's full rights.

We considered:

- **Keeping JWTs with a token ID claim.** It fixes revocation, but a signed token adds nothing once every request reads the record anyway, and rotating `JWT_SECRET` would silently end every API Token.
- **Redis, as before.** Tokens are durable entities that are listed and revoked one by one; Redis holds live launch state.
- **bcrypt or another slow hash.** The secret has 256 random bits, so a fast hash is enough, and it does not cost every API request a bcrypt round.
- **Scopes or Deploy-bound tokens now.** Nobody needs them yet; a `scopes` field can be added later without changing the format.

## Consequences

- Every token issued before #599 stops working, and its owner creates a new one. Hashes left at `user:*:api-token` are never read again and expire with their TTL.
- The `pip_` prefix makes a leaked token recognisable, so secret scanners can match it.
- A user holds at most 20 tokens that have not expired. A token's expiry is chosen at creation: at most a year ahead, or never. A TTL index on `expiresAt` removes expired records.
- `lastUsedAt` is written at most once an hour per token, without waiting for it, so a failed write never fails the request.
- Only a signed-in session (`user-token`) manages tokens. A request authenticated by an API token can't list, create or revoke them, so a leaked token can't mint a replacement that survives its revocation.
- Deleting a user deletes their tokens. Admins have no per-token view.
