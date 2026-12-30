# Deploy Drafts: prepared by editors, published after review

Amends ADR 0019: on a locked Project, whoever may deploy it prepares a Deploy Draft, and only an admin publishes it.

Amended by ADR 0023: publishing a Draft adds a version of the Deploy, and versions are kept.

Amended by ADR 0038: on a locked Project only admins delete a live Deploy.

Amended by ADR 0040: a Project with Test Cases is no longer deployed directly, by anyone. Its Draft is published once the tests passed on it, or by an admin's override.

Under ADR 0019, a locked Project could only be deployed by an admin, so an editor had no way to propose a change to its Deploy. A Deploy Draft lets them. It is a frozen copy of the Project at a Deploy address, like a Deploy, with the required "What is changed". Whoever may deploy the Project prepares it, at an address they may claim for it (ADR 0022), whether the Project is locked or not. An admin then tests it and publishes it. On an unlocked Project, whoever may deploy it may also publish a Draft, or deploy directly as before: the lock is the switch that requires review.

A Draft is never live. It is kept in its own collection (`deployDrafts`), never in the live copy in Redis and never among the stored Deploys. So the public HTTP API, sockets, MCP, Deploy Nodes, Child Launches and the Deploy picker cannot reach it without anyone filtering for it. While it waits, the live Deploy at its address keeps answering unchanged.

Testing happens in Piper only. The route refuses an API Token, so no script or agent can call a Deploy before it is published. A test Launch names no Deploy, so the Deploy's launches and call stats never count it. Since [ADR 0040](0040-pipeline-tests-gate-publishing.md) a Draft is tested by a Test Run of the Project's Test Cases (`POST /api/projects/:project/test-runs` with `draft`), whose Launches are marked `calledVia: "test"`; the one-off test route (`…/drafts/[:prefix/]:slug/launch`) and its dialog are gone, and its old Launches keep `calledVia: "draft"`.

Publishing promotes the Draft as it was reviewed. The Project is not frozen again, because that would ship whatever changed after the review. For the same reason, publishing names the Draft that was reviewed, by its `draftedAt`. A Draft saved again in the meantime is refused with 409, and the reviewer has to look at it again. The Deploy records `deployedBy` and keeps `draftedBy`, `draftedAt` and the Draft's "What is changed". The Draft is then gone.

We considered making Drafts mandatory for editors, a four-eyes rule (the author may not publish), a "changes requested" state and notifications. We left them out. The lock already marks the Projects that need an admin. Rejection is discarding the Draft or a Project comment. The admins' Drafts page lists what waits.

A reviewer sees what a Draft changes against the current version at its address (#1122): the Pipeline, launch request and Environment side by side, compared by the backend (`packages/deploy/draft-changes.ts`). The canvas layout is left out, as it changes nothing a caller gets. Secret Variables that differ are named, and their values are never sent.

## Consequences

- An address holds at most one Draft; saving again replaces it. A Draft claims its address as a Deploy does (#708): another Project's Deploy or Draft there is a 409, in both directions.
- Discarding a Draft is up to whoever may draft the Project (ADR 0022; before it, the owner of its prefix or an admin). Discarding is allowed on a locked Project.
- Deploys record `deployedBy` from now on; older ones have none.
- The admins' Drafts page lists the Drafts of every Project, not only an admin's own and their Teams' as Project lists do (ADR 0012): an admin may publish any of them, and could not find them otherwise.
- Deleting a Project discards its Drafts, which nothing depends on; its Deploys stay, as before. Discarding frees the addresses its Drafts claimed.
- A Launch of the old Draft test shows as "Draft test" in the Project's launches, one of a Test Run as "Test".
- Turning a published Deploy back into a Draft, a publish history, and protecting live Deploys of a locked Project from removal are separate decisions.
