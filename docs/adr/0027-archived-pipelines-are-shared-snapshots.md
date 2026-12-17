# Archived Launches refer to a shared pipeline snapshot

Amends ADR 0025 (Launch storage roles) (#941).

ADR 0025 had `archive_launch` copy the pipeline onto every finished Launch's `launches` document. A pipeline carries its Node scripts, so the copy was about 20 KB of a 54 KB document, and Launches of the same Deploy version all held the same one. On production, about 135,000 Launches a day took `launches` from 15.8 GB to 29.4 GB within a day of the archive shipping. That is more than the WiredTiger cache, and disk use grows with traffic.

An archived Launch now refers to its pipeline by content:

- **`pipelineSnapshots`** holds one document per distinct pipeline: `{ _id: <hash>, pipeline, usedAt }`. The hash is the hex SHA-256 of the canonical JSON of `toPlain(pipeline)`: object keys sorted, arrays in order (`utils/stable-stringify.ts`, no dependency). Equal pipelines therefore share one snapshot, whatever their origin: Deploy, Child, MCP, Project, playground or Draft.
- **Archiving** upserts the snapshot first, then stores `pipelineHash` on the Launch in place of `pipeline` (and removes a `pipeline` an earlier archive left). The upsert writes the pipeline only when the snapshot is new, as `$literal` (#815), and moves `usedAt` forward to now, never back. A snapshot is never changed after that: the same hash means the same content. Each failure is stored with its Node's title (`nodeTitle`), so the launches list shows it without reading a pipeline.
- **Reading**: `GET /api/launches/:id` attaches the snapshot's pipeline with one `findOne` once the live state is gone, so its response is unchanged. `/state` reads only the snapshot's `outputs`, which type the output values, and answers 404 if the snapshot is gone (the Launch is being deleted) instead of untyped values. `/data` and the Node routes never read the snapshot. Readers use the embedded `pipeline` of a Launch without `pipelineHash`.
- **Deleting**: the retention cleanup (`clean_launches`, ADR 0024) deletes the snapshots whose `usedAt` is more than a day before the retention's cutoff, through the `used_at` index (migration `000034`). A Launch the retention keeps was archived after the cutoff, and archiving marks its snapshot used before it stores the hash, so no kept Launch loses its snapshot. The extra day is a margin for clocks that differ between processes.
- **Existing Launches** are not backfilled. They keep their embedded `pipeline` and are read through it until the retention deletes them.
- **Redis** is unchanged: the live state keeps its own copy of the pipeline while the Launch runs.

We considered referring to the Deploy version, which is already frozen (ADR 0023). Versions can be deleted while the retention still keeps their Launches: by hand, by the `keepDeploys` cleanup, or by removing the Deploy's address. A Launch records only the address `{ prefix, slug }`, not the version. A reference would also leave Project, playground and Draft Launches with a copy each. We considered keeping the copy only for those origins, but Project Launches repeat the same pipeline between edits too. That option also needs two read paths for good.

## Consequences

- `launches` documents lose the pipeline. Mongo stores each distinct pipeline once for the retention, plus a day.
- Reading an archived Launch's pipeline or state costs one more `findOne`, by `_id`.
- A Launch archived before this change keeps its embedded pipeline until the retention deletes it (90 days at the most). Until then, every reader falls back to it. A follow-up removes that fallback.
- Rolling back to a version before this change leaves Launches archived since without a pipeline on the canvas and with untyped `/state` outputs: the older readers know only the embedded `pipeline`.
- Migration `000034_add_pipeline_snapshots_used_index` must be applied before the cleanup runs on a large collection. Without the index, the cleanup scans `pipelineSnapshots`.
