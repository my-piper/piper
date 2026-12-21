# A scope id belongs to one Project

Agreed 2026-12-21 (#1051). Amends ADR 0032: Launches of another Project no longer share your Scope. Amended by ADR 0034: the Scope moved to the Project, so saving the Project's Scope claims its id; deploys, Drafts and rollbacks claim nothing.

A Scope id (`RunScope.id`) is free text chosen per Deploy, and it is global across the instance: the Scope's Redis list is keyed by the bare id, as are the `piper_scope_*` metric labels and `launch_runs.scope` in ClickHouse. Nothing checked who used an id, so Deploys of different users could share one Scope. Since ADR 0032 the newest Launch of a Scope sets its `maxConcurrent` for every Launch in it, so another owner's Deploy with the same id could raise or lower your limit, not just take places in the list.

The rule now, modelled on Deploy addresses (ADR 0022, ADR 0023):

- **The first Project to deploy or draft with an id holds it.** The claim is stored in `scopeClaims` (`_id` = the id, `project` = the holder). Every Deploy, version and Draft of that Project may use the id, at any of its addresses, whoever deploys it (owner, Team members, admins; ADR 0012).
- **Activated or not.** An id that is saved but not activated is claimed too. Draft tests already queue in the Draft's Scope, the id is written to ClickHouse either way, and its owner can switch it on later without a new id. Saving the Project's Pipeline claims nothing.
- **Another Project's id is refused.** A deploy or Draft with it answers 409 `This scope ID is used by another Project` (`claimScope`, `backend/packages/deploy/claim.ts`). Two first claims at once are decided by the unique `_id`. The deploy form shows the error on the scope ID field.
- **Admins may use a held id without taking it over.** That is a deliberate share across Projects, made only by an admin.
- **A rollback claims too.** Making an older version current (`makeCurrent`) claims its id again, since it may have been released and claimed by another Project meanwhile; then it answers 409 and the address keeps its current version.
- **A claim is released once nothing current of the Project names the id**: neither the current version at one of its addresses nor one of its Drafts. It is checked after a deploy, a rollback, a Draft saved, published or discarded, the Project deleted and a Deploy removed (`releaseScopes`). Older versions never launch again, so they do not count. A failed release is logged and released at the next of those steps.
- **A fresh claim is kept for a minute.** A deploy, Draft, publish or rollback claims its id before it writes what names it (`usingScope`), and a claim the Project already holds is dated again. A release for the same Project in between would see the id unused and free it, so a release skips claims made within `SCOPE_CLAIM_GRACE_MS`. A write that fails releases only a claim it made itself, and only if nothing dated it again since: other writes of the Project may be under way, and the live copy in Redis may still name the id the write meant to replace. An id replaced within a minute of being claimed stays held until the Project's next release; deleting a Project releases at once.
- **Publishing a Draft claims too.** A Draft saved before this rule holds no claim, so publishing it claims its id like a deploy, and answers 409 when another Project holds it.

## Considered

- **Namespace the id by Project or owner.** No conflicts to explain, but the Redis key, the metric labels and the Grafana and ClickHouse history would all change. Launches already waiting compute their key from the bare id, so their lists would need a migration. A claim keeps every key as it is.
- **The user, or the Project's Team, as the holder.** A user claim locks Team members out of their own Project's Scope; a Team claim changes holder when a Project moves between Teams. The Project matches who owns a Deploy address.
- **Sticky claims.** Simpler, but an id a Project stopped using would stay blocked for every other Project.
- **Reserved ids, or a check while typing.** Left out, as for addresses: an admin removes a squatted Deploy.

## Consequences

- Mongo migration `000043_add_scope_claims` adds the collection with an index on `project`. Nothing is backfilled: the first deploy or Draft after the release claims each id, and Deploys already live keep running unchanged until they are next deployed. An id that several Projects share today belongs to the first of them to deploy or draft again; the others then get 409 and pick another id.
- A Project's Scope is its own: only its Launches, and those an admin deploys on purpose with its id, set its limit and take its places.
- When an id passes to another Project, the Launches of the old holder still waiting leave its list as they end: until then they share the Scope, and the new holder's Launches set its limit (ADR 0032). The list is keyed by the bare id, so they cannot be told apart.
- A Deploy removed while its release fails leaves the claim until the Project's next release; with the Project gone, an admin deletes it from `scopeClaims`.
- A Child Launch still fails when its Deploy's activated Scope is the parent's (ADR 0011); a claim does not change that check.
