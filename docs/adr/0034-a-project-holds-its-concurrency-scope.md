# A Project holds its concurrency Scope

Agreed 2026-12-21 (#1059, #1052). Supersedes ADR 0032's "the newest Launch sets the limit": saving the Project's Scope sets it. Amends ADR 0033: a scope id is claimed when a Project saves it, not when it deploys or drafts with it.

A Scope used to be part of each Deploy version and Draft. The deploy or draft request carried it, and every version froze its own copy. Since ADR 0032 the limit in force was the one the newest Launch carried, so changing a limit still took a redeploy plus one new Launch. A rollback brought an old limit back, each address kept its own copy, and the deploy form edited the Scope as if it belonged to one version. The form also autosaved it into the pipeline YAML, so a cloned Project silently shared its id.

The rule now:

- **The Scope belongs to the Project.** `Project.scope { id, maxConcurrent }` lives in Mongo and is saved by `POST /api/projects/:_id/scope` (`saveProjectScope` in `packages/projects/project-scope.ts`). Whoever may deploy the Project may save it, and on a locked Project only admins (ADR 0012, ADR 0019). The id matches `^[a-z0-9_]{5,40}$`, and `maxConcurrent` is a whole number of at least 1. There is no `activated` flag: a Project with a Scope enforces it, and `scope: null` clears it.
- **Deploys carry no Scope.** It is gone from `pipeline.deploy`, `DeployRequest`, Deploy versions and Drafts. A body that still sends `scope` has it dropped as an unknown field. The pipeline schema keeps an ignored `deploy.scope`, so older pipelines and exports still validate.
- **A Launch reads the Scope as it is now.** `deploys.launch` reads the Project's Scope (`projectScope`) and copies it into the Launch and its `run_launch` job as a `RunScope` with `activated: true`, as before. The read goes to the Redis copy `project:<id>:scope`, which holds the Scope's JSON or `none`. A missing copy is built again from Mongo, so a Project without a Scope costs one read too. A Draft test runs in the Scope but does not set its limit (ADR 0032). Playground launches stay unscoped. The Child Launch guard compares the child Deploy's Project Scope with the parent's.
- **Saving applies at once.** The save writes the limit to `launches:scopes:max-concurrent` (`liveState.setScopeLimit`) and wakes the waiting Launches a raise lets in (`scopeLimitSet`), with no deploy and no new Launch. A Scope with no Launch in its list is left alone, and its next Launch sets the limit. A new Launch still writes its limit when it joins (ADR 0032). Since it copied the Project's Scope, that limit is the one saved.
- **Saving claims the id (ADR 0033).** A scope id belongs to the first Project that saves it (`usingScope` in `packages/projects/scope-claims.ts`); another Project's id answers 409, except for admins, who use it without taking it over. The claim is released once the Project's saved Scope no longer has the id: after a save that changes or clears it, past the minute's grace, and at once when the Project is deleted. Deploys, Drafts, publishing and rollbacks claim and release nothing any more. A claim whose Project no longer has the id, such as one a deploy made under ADR 0033 before this change, is taken over by the next Project that saves the id, once past the grace. The card shows the 409 on its ID field.
- **A Scope the Project leaves becomes unlimited.** When the id changes or is cleared, the old Scope's limit is set to 0, so the Launches still waiting in it start instead of waiting for a Scope nobody uses. If another Project still has that id, the limit is left as it is.
- **A clone has no Scope**, and a deleted Project's Deploys, which outlive it (ADR 0021), launch without one: deleting the Project releases its claim and drops its Redis copy, so they never run in an id that has passed to another Project.

## Considered

- **Move the fields only, and keep the frozen copies.** A Save that changes nothing until the next deploy is misleading.
- **A global Scope registry on an admin page**, which Projects pick from. It allows sharing on purpose, but it contradicts #1051, where the Project holds its id.
- **Rewrite the Scope into every current Deploy on save.** The launch path would stay untouched, but the copy would be denormalized, and every rollback would have to copy it again.
- **Read the Project from Mongo on every launch.** That costs a Mongo read on the hottest path. The Redis copy keeps it to one GET.

## Consequences

- Changing a limit is a Save on the Deploy tab. It reaches waiting Launches at once.
- Migration `000044_project_scopes` gives each Project the activated Scope of its most recently deployed current version and drops inactive or invalid ones. It also takes `scope` out of every stored `pipeline.deploy`. Projects whose addresses had different Scopes keep the newest. It claims each migrated id for its Project, keeping a claim another Project already holds; when two Projects end up with one id, the older Project gets the claim and the other shares it until it saves its Scope again.
- Projects that share an id, by an admin's save or by the migration, share one limit, the one saved last. Only one of them holds the claim. When it leaves the id or is deleted, the claim passes to a Project that still has the id, so no third Project can take it while it is shared.
- Two saves of one Project at once may each see the old Scope; the one that loses may skip making the Scope it left unlimited. Its waiting Launches follow the limit at their next look, at least every minute (ADR 0031).
- The down migration puts each Project's Scope back into its `pipeline.deploy` as an activated Scope. Deploy versions and Drafts never lost theirs in Mongo.
- An API caller that set the Scope in a deploy body now sets it with the scope endpoint.
