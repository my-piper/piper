# Launch storage roles: Redis runs, Mongo keeps the history, ClickHouse measures

Extends ADR 0024 (one Launch retention setting) (epic #901). Amended by ADR 0027: the pipeline is no longer copied onto each Launch, which refers to a shared snapshot instead. Amended by ADR 0035: the sweep ends a quiet Launch as `error` only when it still has planned jobs or keeps no list of them.

A finished Launch's Nodes (their inputs, outputs, status, state, progress, Child Launches and logs) were only in Redis. The history could therefore show a Launch's canvas only as long as its live state lasted, and Redis had to hold every Node's data in memory for the whole retention. The `launches` document got pieces during the run (rendered inputs, outputs, errors, status) but never the pipeline or a Node.

Each store now has one role for Launches:

- **Redis** holds a Launch while it runs: the live state of `packages/launches/live-state`, as before.
- **Mongo** holds the history. `launches` is still inserted at the launch request, with the fields jobs add during the run. When the Launch ends, `archive_launch` copies the rest from the live state: the pipeline, errors and failures onto `launches` (the pipeline as a reference to a shared snapshot since [ADR 0027](0027-archived-pipelines-are-shared-snapshots.md)), and one `launchNodes` document per Node (`_id: "<launch>:<node>"`, with `status`, `state`, `progress`, `inputs`, `outputs`, `children` and `logs`, the logs capped as in Redis; a pipeline input's default by reference in `inputDefaults` since #950, [ADR 0027](0027-archived-pipelines-are-shared-snapshots.md)). Not archived: the environment (`launches` has it from the request), locks, heartbeats, the job list and execution timings.
- **ClickHouse** holds metrics only, fed from Kafka as before. It is not a history: nothing reads a Launch's detail from it.
- **S3** files of a Launch expire outside the app (#896).

Details:

- **When**: the first recorded outcome of a Launch (`recordLaunchRun`, done, error or interrupted) plans `archive_launch` 10 s later, so the Nodes the end stopped and the output jobs it planned write their last values first. Planning is not awaited: the outcome's notification and metrics never wait on the queue. A Launch ends on its first outcome while other Nodes may still run, so a job that finds a Node holding its processing lock archives what is there and plans itself again. Each Child Launch is archived when it ends. The job retries with backoff and archives again idempotently: each Node is replaced by its `_id`. The `launches` document is updated first, and a Launch deleted meanwhile gets no Nodes.
- **Size**: a single state, inputs or outputs value over 1 MB of BSON is stored as `{ truncated: true, size }`. A Node document still over 15 MB of BSON (MongoDB's limit is 16) loses its log lines, keeping their count in `dropped`, and then every value but its status and progress is replaced by its size. Status and progress are always kept, so a finished Node never loses its run state (#903): progress is counts only, and an error message over 64 KB is cut.
- **User data** goes into updates as `$literal`, so keys with "." or "$" stay as given (#815).
- **Retention** stays ADR 0024's: the periodic cleanup and `DELETE /api/launches/:id` remove a Launch's `launchNodes` with it. No TTL index, for the reasons ADR 0024 gives.
- **The `set_launch_*` jobs stay** for now: they render inputs and outputs (S3 copies, `setOutputData`), save artefacts and push socket events while the Launch runs, and the routes still read their Mongo fields.

- **Reading** (#899): every per-launch route reads the live state while it lasts and then the archive, with the same response shapes, so the canvas, Deploy API callers and MCP see no difference: `/state` and `/data` from `launches.archived` (the pipeline outputs' values and shown data, with the errors), the Node routes and `/logs` from `launchNodes`, `GET /api/launches/:id` with the archived pipeline. Jobs answer `[]`. A Launch's status resolves from the live state, then the status stored on it; ClickHouse is no longer asked, and the `backfill-statuses` command is gone. Deleting a running Launch answers 409.

- **Redis after the archive** (#900): a Launch's live state keeps the retention as a safety TTL while it runs (ADR 0024). Once `archive_launch` stored a Launch with no work left (no Node holds its processing lock, no retry or repeat is due later), it marks the archive complete (`launches.archived`, written last, so a partial archive is never taken for one) and every key of it gets a grace of 10 minutes (`LAUNCH_ARCHIVED_GRACE`), in one batch, for open clients and jobs in flight; the routes then read the archive. This replaces ADR 0024's rule that Redis keeps a finished Launch for the whole retention. A key written after the archive gets the safety TTL again.
- **The sweep** (`sweep_launches`, periodic, every 5 minutes, #900), among the Launches the retention keeps: an ended Launch without an archive whose live state is still there is archived again (its archive was never planned, or failed for good); a Launch that never ended and showed no sign of activity for an hour (no heartbeat, no processing lock, its active-until and every delayed job's due time past) is ended in the worker as `error`: the worker checks again and claims the run with its error in one guarded step, so a Launch that ended meanwhile keeps its outcome with the error "The launch was abandoned: it showed no activity for an hour", which plans its archive; each run goes through every candidate, not a first batch; archived Nodes of the last hour whose Launch is gone (a delete racing the archive) are deleted (`launchNodes.archivedAt`, indexed).

We considered ClickHouse as the history: its rows cannot be updated, a direct insert would be needed to know when a Launch is stored, and user payloads would mix with analytics. We considered an S3 snapshot per Launch: write-once and cheap, but it adds a private bucket served through the API and a second history store next to Mongo. We considered embedding the Nodes in `launches`: one read, but large pipelines with JSON outputs and logs approach the 16 MB document limit.

## Consequences

- The history shows a finished Launch's canvas from Mongo, however long Redis keeps it.
- Mongo grows by one document per Node of every finished Launch for the retention's days.
- A Launch that dies without an outcome is ended and archived by the sweep about an hour after its last sign of activity; one whose archive could not be planned is archived by the sweep within 5 minutes.
- Redis holds finished Launches for minutes instead of the retention's days.
- `launching.run` no longer tries to drop a `request` field that does not exist: the launch request stays on `launches`, which the history needs.
