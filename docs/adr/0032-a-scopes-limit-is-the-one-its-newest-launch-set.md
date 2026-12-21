# A Scope's limit is the one its newest Launch set

Agreed 2026-12-21 (#1012). Amends how ADR 0029 and ADR 0031 read `maxConcurrent`.

Amended by ADR 0033: a scope id belongs to one Project, so only that Project's Launches set its limit. Superseded in part by ADR 0034: saving the Project's Scope sets the limit.

A Launch copies its Deploy's `scope` when it is launched, into its `run_launch` job and into the Launch. Each waiting Launch used to compare its position with its own copy, and a leaving Launch woke as many as its own copy allowed. Raising a Deploy's limit therefore helped only the Launches launched after the change. During the incident of #1006 about 1,500 Launches waited under the old limit, and a higher one would not have reached them.

The rule now:

- **The newest Launch sets the Scope's limit.** A new Launch writes its `maxConcurrent` to the hash `launches:scopes:max-concurrent`, field = Scope id, when it joins (`liveState.create`), as `0` when it is unlimited. Admission (`turnInScope`), the part of the list a turn reads, the wake of a leaving Launch (`leaveScope`) and `piper_scope_stalled` all read the limit from there (`scopeLimit`). Every Launch in the Scope, waiting or running, follows the Scope's current limit.
- **Only a new Launch writes it.** A look at the Scope (`scopeQueue`) and a Launch that joins again (`rejoinScope`) never set it: old Launches would put their old limit back. A Draft test (`calledVia: "draft"`) joins the Scope and follows its limit but does not set it, so trying a value out in a Draft does not change production (`setsScopeLimit`).
- **A raised limit wakes the Launches that fit.** `create` reads the limit it replaces in the same step. When the new one is higher, or unlimited after a limited one, the Launches waiting within it are woken as a freed slot would wake them (`scopeLimitSet`). A Scope that had no limit set counts as raised.
- **A lowered limit evicts no one.** A running Launch keeps its slot until it ends (ADR 0029); new starts wait until fewer than the new limit run.
- **A missing limit falls back to the Launch's own.** The field goes when the Scope's list empties, and a race between leaving and joining can lose it. A Launch then uses the `maxConcurrent` it was launched with until the next new Launch sets the limit again. The copies in the `run_launch` job and the Launch stay as a record of what it was launched with.

## Considered

- **The largest, or the smallest, limit among the Launches in the Scope.** The newest Deploy config is what its owner wants now; the largest keeps an old high limit alive, the smallest an old low one.
- **Read the Deploy from Mongo on each pass.** A Scope id is shared across Deploys and Deploy versions, so "the Deploy" is not one record, and each pass would cost a Mongo read.
- **Wake on every join.** A join that does not raise the limit cannot admit anyone; waking only on a raise keeps a busy Scope from reading itself on every Launch.

## Consequences

- Raising a Deploy's limit takes effect for the waiting Launches with the first Launch of the new version.
- A Scope id was global and nobody owned it (#1051): Launches of another Deploy with the same id set your limit too, higher or lower, not only took places in the list. ADR 0033 gives each id to one Project.
- During a rollout, old workers still write the limit on each look at the Scope, so it can flip between old and new values until the old workers are gone.
- `piper_scope_max_concurrent` shows the limit in force, not the last Launch that looked.
