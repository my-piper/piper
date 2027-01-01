# An archived Project is hidden and its Deploys refuse calls

Agreed 2027-01-01 (#1156). Amends ADR 0019 and ADR 0038.

Projects that are no longer used stayed in the Projects list, and their Deploys kept answering. Deleting one loses the Pipeline and leaves its Deploys answering, with no Project left to manage them from (ADR 0021). We added a state in between: an **Archived Project**.

The rule:

- **The Projects list leaves Archived Projects out unless they are asked for.** `GET /api/projects` takes `archived=true`, which adds them to the same list, each marked. The export, the Folder counts and the Tag picker show the same set as the list; the count in the menu never includes them. Anything addressed by its ID is unaffected: the Project page, its Launches, Deploys, tests and stats.
- **Calls of its Deploys are refused.** The Deploys, their versions and their addresses stay as they are, so unarchiving puts them back in service at once and no other Project can claim the addresses meanwhile. The refusal covers every caller: the HTTP API (403), MCP (the Deploy is left out of the `/mcp` tool list, so a call by its name finds no tool; on its own per-Deploy URL the call answers an error result) and Deploy nodes in other Pipelines (the node fails and is not retried). It says that the Project is archived: a 404 would read as a wrong address.
- **Nothing of it goes live.** Deploying, publishing a Draft and making a version current are refused until it is unarchived, for admins too, and the client hides those controls (ADR 0039). Saving a Draft, testing it and removing Deploys still work.
- **Everything else stays as it was.** Whoever could open, edit or launch the Project still can, in the Playground and in Test Runs. Launches already running when it is archived run to the end.
- **Whoever may deploy the Project archives and unarchives it; on a locked Project only admins.** Archiving switches off the Deploys that the lock protects (ADR 0019, ADR 0038), so it follows the deploy rule and not the wider edit rule.

We considered archiving as visibility only, with the Deploys still answering. Then an archived Project could still carry production traffic while nobody sees it in the list, which is the opposite of what archiving is for. We also considered removing the live Deploys on archive: unarchiving could not bring them back, and the addresses would be free for another Project to take.

## Consequences

- A Project stores `archive: { createdBy, createdAt }` while it is archived and no `archive` otherwise, so existing Projects need no migration. Archiving an Archived Project keeps the first archive.
- The refusal is checked where every call of a Deploy ends (`launch` in `packages/deploy`), by reading the Project, not the Deploy: the live copy in Redis is not rewritten on archive. A Deploy with no Project, or whose Project is gone, stays callable.
- The Deploys of Archived Projects are not offered when a Deploy node is added (`GET /api/me/deploys`). A Deploy node that already points at one stays in its Pipeline and fails when it runs, with the reason.
- A per-Deploy MCP URL still lists the tool of an archived Project's Deploy; calling it answers the refusal.
- Before archiving, the client asks `GET /api/projects/:_id/archive` how many Deploys stop answering and confirms when there are any. It does not search other Projects for Deploy nodes that depend on them.
- A clone starts unarchived, and export and import leave the archive out: both make a new Project with no Deploys.
- Deleting an Archived Project that still has Deploys answers 409: the Deploys of a deleted Project are callable, so the delete would switch them back on. Delete the Deploys or unarchive it first.
- The lock and the archive are independent: a Project can be both.
- Periodic jobs (Deploy and Test Run retention, node update checks) treat an Archived Project as any other.
- "Archive" also names what `archive_launch` does to a finished Launch (ADR 0025). The two never meet: one is a state of a Project, the other a copy of a Launch.
