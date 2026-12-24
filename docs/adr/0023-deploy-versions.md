# Deploy versions: every deploy is kept, the address points to one

Amends ADR 0008 (a redeploy replaced the Deploy), ADR 0021 (a publish history was left for later) and ADR 0022 (who may change a Deploy) (#785, epic #788).

Amended by ADR 0038: on a locked Project only admins remove an address.

A Deploy address (`prefix/slug`) used to hold exactly one Deploy, stored under the address as its `_id`, and each redeploy overwrote it. There was no history and no way back after a bad deploy. Now every deploy is an immutable version with its own id, and the address points to the version it answers with.

- **Versions**: `deploys` holds one document per version, with its own ObjectId-string `_id`, its `prefix` and `slug` and a `version` number: v1, v2… per address. A number is never reused, even after its version is deleted.
- **Addresses**: `deployAddresses`, keyed by the address, holds the owning `project`, the `current` version's `_id`, `currentSince`, `currentBy`, `versions` (the `_id`s it keeps) and `lastVersion`, the counter that numbers versions. It claims the address: another Project deploying there gets 409, as before (#708). A Draft still claims its address in `deployDrafts` (ADR 0021), and each collection checks the other.
- **The live copy** in Redis stays keyed by the address and mirrors the current version. The address is the only public way to call a Deploy: the HTTP route, MCP and Deploy Nodes read the live copy as before, and Launches keep recording only the address. "Calls" stay per address.
- **New versions**: a deploy and a published Draft both add a version and make it current. The Project is not frozen again on publish (ADR 0021).
- **Make current** (a rollback, or forward again) works on any kept version of the address. It rewrites the live copy and records `currentBy` and `currentSince`; there is no separate audit log. Deploy Nodes see it like a redeploy: changed inputs or outputs make them fail until refreshed.
- **Deleting**: "Delete version" removes a version that isn't current; the current one is refused with 409. "Remove address" (`DELETE /api/deploys/[:prefix/]:slug`) deletes every version, the address and its live copy, and frees the address.
- **Access**: whoever may open the Project lists its versions; whoever may deploy it (ADR 0012, ADR 0022) makes one current and deletes them. On a locked Project (ADR 0019) only admins make a version current, answered with 403 and the reason as a deploy is; deleting a version, like removing the address, is not gated by the lock. A deleted Project's Deploys stay, and nothing cleans them up.
- **The list** (`GET /api/projects/:project/deploys`) is one flat list of versions, newest deployed first, with `version` and `current`, the current one with `currentSince` and `currentBy`. It filters by address and pages by cursor (the `_id` of the last version listed) instead of the old 20-row limit.

We considered keeping the address as the Deploy's `_id` and pushing older copies into a history array on it, and keeping history in a separate collection while the live Deploy stayed under the address. Both make "make current" a copy between two places. One document per version with a pointer makes rollback a pointer change, and the Redis copy only follows the pointer.

- **Cleanup** (#786): the Project setting `keepDeploys` is empty (keep all) or at least 2. Each address then keeps its current version and the newest others by `deployedAt`, N in total, so a rollback to an older version keeps it. It runs inline after each new version (deploy or published Draft) for that address, and for every address of the Project when the setting changes. Each version goes through the same guarded delete as "Delete version", so the current one is never deleted. A failed cleanup is logged and never fails the deploy; the next one cleans up again. The lock doesn't stop it, as it doesn't stop deleting a version. A deleted Project's Deploys are never cleaned up, as nothing runs it for them.

Calling a specific version by id, and an audit log of pointer changes, are out of scope.

- **The UI** (#787): the Deploy page lists the versions in one table with the address filter and paging. A version that isn't current offers Make current (not to a non-admin on a locked Project) and Delete version; the current one offers its Calls and Delete deploy, whose confirmation counts the versions it deletes. Before making a version current the page compares its inputs and outputs (`GET /api/projects/:project/deploys/:deploy/sockets`) with the current version's, and warns that Deploy Nodes using the address need a refresh when they differ. The Project settings dialog sets `keepDeploys`.

## Consequences

- Mongo migration `000026_deploy_versions` makes each existing Deploy v1 of its address under a new ObjectId, marked current, keeping `deployedAt`, `deployedBy`, `draftedBy` and `draftedAt`; `currentBy` is its `deployedBy` and `currentSince` its `deployedAt`. It normalises an empty `prefix` to `null`, creates the `deployAddresses` collection and indexes `deploys` by address and version (unique) and by Project and `deployedAt`. Its `down` keeps only the current versions, re-keyed by address, and drops `deployAddresses`: older versions are lost. The live copies in Redis need nothing: they already mirror the only version.
- A Deploy's `_id` no longer names its address: code that looks a Deploy up by address reads `deployAddresses` or the live copy.
- `GET /api/:prefix/:slug` and the live copy now carry the version's `_id` and `version`.
- The Deploys a user can pick (`GET /api/me/deploys`, MCP) are the current versions only.
- Every change to an address is one guarded update of its `deployAddresses` document, so the version list, the pointer and the owner can't disagree:
  - Making a version current matches only while the Project holds the address and the address keeps that version. Otherwise it is a 404 and the live copy isn't written, so a version left over from a removed address can never take over an address another Project claimed since.
  - Deleting a version pulls it from the address only if it isn't current, in the same update, so a version being made current isn't deleted, and a deleted one can't be made current.
  - Removing an address first marks it `removing`. From then on it takes no new version and makes none current, so no version outlives it. A retry after a failure goes on from the mark.
  - A deploy that finds its new version no longer kept, because the address was removed meanwhile, deletes it and answers 409. A version left behind by a removal that failed halfway is dropped when its number is given again at the address.
- Concurrent deploys to one address get distinct numbers. The pointer (Mongo) and the live copy (Redis) are still written one after the other, so concurrent deploys or rollbacks of one address can leave the live copy on another version than the pointer until the next deploy or "Make current". We accept that, as a redeploy racing another one did before.
- A list cursor that names no version of the Project gives an empty page, never the first one again.
