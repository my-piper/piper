# Backend open decisions

Found while extending backend test coverage (2026-10-20). Each item needs a
product or compatibility decision before it is changed.

## Any logged-in user can read another user's profile

`GET /api/users/:id` (`api/users/get-user.ts`) returns another user's email and
roles to any logged-in user. Decide whether this should be admin-only, limited
to the current user, or reduced to public fields.

## Password change does not ask for the current password

`api/me/change-me-password.ts` updates the password with only a valid session.
A stolen session can take over the account permanently.

## Signup confirmation codes are never deleted

After a successful signup, the confirmation code stays in Redis until it
expires (`api/users/signup.ts`). Deleting it after use prevents reuse.

## Authentication and permission status codes

Missing login (`You aren't logged`) returns 401 through `UnauthorizedError`
since #476, and the frontend sends it to the login page. Missing role (`You
aren't admin`) still returns 400 through `DataError`; 403 would be
conventional. Since ADR 0019 the backend has `ForbiddenError` (403), which the
frontend shows as a message without signing the user out; it is used for
locked Projects and the lock routes, and the role checks could move to it.

## Usage record times depend on the server time zone

`dateTransformer` (`utils/transform`) serializes job dates as `yyyy-MM-dd HH:mm:ss` in
the process's local time zone and drops milliseconds. `processedAt` in pipeline
usage records therefore depends on the worker's time zone. Either confirm that
every worker runs with the same `TZ`, or switch job dates to ISO 8601 UTC.
The node jobs route (`GET /api/launches/:launch/nodes/:node/jobs`) already
answers ISO 8601 UTC since #519.

## ESLint cannot lint application code

`npx eslint api/...` crashes on `main` with "Error while loading rule
'@typescript-eslint/no-unused-expressions'" (ESLint 9.17 and the installed
typescript-eslint plugin disagree). CI lints only `tests`. Aligning the versions
would let CI lint the whole backend.
