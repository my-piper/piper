# Archived Launches refer to a shared pipeline snapshot

Amends ADR 0025 (Launch storage roles) (#941).

ADR 0025 had `archive_launch` copy the pipeline onto every finished Launch's `launches` document. A pipeline carries its Node scripts, so the copy was about 20 KB of a 54 KB document, and Launches of the same Deploy version all held the same one. On production, about 135,000 Launches a day took `launches` from 15.8 GB to 29.4 GB within a day of the archive shipping. That is more than the WiredTiger cache, and disk use grows with traffic.

An archived Launch now refers to its pipeline by content:

- **`pipelineSnapshots`** holds one document per distinct pipeline: `{ _id: <hash>, pipeline, usedAt }`. The hash is the hex SHA-256 of the canonical JSON of `toPlain(pipeline)`: object keys sorted, arrays in order (`utils/stable-stringify.ts`, no dependency). Equal pipelines therefore share one snapshot, whatever their origin: Deploy, Child, MCP, Project, playground or Draft.
- **Archiving** upserts the snapshot first, then stores `pipelineHash` on the Launch in place of `pipeline` (and removes a `pipeline` an earlier archive left). The upsert writes the pipeline only when the snapshot is new, as `$literal` (#815), and moves `usedAt` forward to now, never back. A snapshot is never changed after that: the same hash means the same content. Each failure is stored with its Node's title (`nodeTitle`), so the launches list shows it without reading a pipeline.
- **Reading**: `GET /api/launches/:id` attaches the snapshot's pipeline with one `findOne` once the live state is gone, so its response is unchanged. `/state` reads only the snapshot's `outputs`, which type the output values, and answers 404 if the snapshot is gone (the Launch is being deleted) instead of untyped values. `/data` never reads the snapshot; a Node's inputs read it only for the defaults below. Readers use the embedded `pipeline` of a Launch without `pipelineHash`.
- **Deleting**: Mongo deletes a snapshot itself once its `usedAt` is more than the retention plus a day old, through the TTL index `used_at` on `usedAt` (migration `000035`, #947; it replaced the plain index of `000034` and the delete query `clean_launches` ran before). The migration sets `expireAfterSeconds` to 91 days (the longest retention, 90, plus one), so nothing a kept Launch needs expires before the first sync lowers it to the setting. The retention cleanup (`clean_launches`, ADR 0024) keeps it at `(keepDays + 1) × 86400` with `collMod`, only when it differs, as it keeps the ClickHouse TTL (`syncSnapshotRetention` next to `syncClickhouseRetention`), so raising or lowering `keepDays` applies to existing snapshots too. Without the TTL index (the migration not applied) it logs a warning and changes nothing. A Launch the retention keeps was archived after the cutoff, and archiving marks its snapshot used before it stores the hash, so no kept Launch loses its snapshot. The extra day is a margin for clocks that differ between processes, and the TTL monitor's own delay (it runs every 60 s) only keeps snapshots longer.
- **Existing Launches** are not backfilled. They keep their embedded `pipeline` and are read through it until the retention deletes them.
- **Redis** is unchanged: the live state keeps its own copy of the pipeline while the Launch runs.

We considered referring to the Deploy version, which is already frozen (ADR 0023). Versions can be deleted while the retention still keeps their Launches: by hand, by the `keepDeploys` cleanup, or by removing the Deploy's address. A Launch records only the address `{ prefix, slug }`, not the version. A reference would also leave Project, playground and Draft Launches with a copy each. We considered keeping the copy only for those origins, but Project Launches repeat the same pipeline between edits too. That option also needs two read paths for good.

## Pipeline input defaults are read, not copied (#950)

A pipeline input's default is part of the pipeline, so a Launch refers to it instead of copying it. On production, a 119 KB `json` default that callers never send was copied twice into each of about 18,000 Launches a day: once onto the Launch, once onto the archived Node it Flows into. That came to about 28 of the 42 GB in `launches` and `launchNodes`.

- **The Launch's inputs**: `storeLaunchInputs` stores an input the request leaves out as `{ title, type, order, fromDefault: true }`, without `data`, when its data is made from the value alone (`boolean`, `integer`, `float`, `string`, `string[]`, `json`). A file default (`image`, `image[]`, `video`, `audio`, `archive`) is downloaded and copied for the Launch, so it is stored with its data as before. `GET /api/launches/:id` fills the data in from the pipeline it attaches (live, else the snapshot). The launches list and its `set_inputs` event serve the marker as stored, and a card shows such an input as "default": a default is the same on every card.
- **An archived Node's inputs**: `archive_launch` leaves out an input whose value equals the default of a pipeline input that Flows into it (compared as the live state encodes the Node input's type), and names that pipeline input in `inputDefaults: { <input>: <pipeline input> }`. An equal value reads back the same whatever it came from, so the live state does not track where a value came from. The Node inputs route reads the snapshot's `inputs` and `nodes` to fill them in, only for a Node that has `inputDefaults`.
- Documents stored before this keep their values and are read as they are.

## Consequences


- `launches` documents lose the pipeline. Mongo stores each distinct pipeline once for the retention, plus a day, and expires it with a TTL index.
- Reading an archived Launch's pipeline or state costs one more `findOne`, by `_id`.
- A Launch archived before this change keeps its embedded pipeline until the retention deletes it (90 days at the most). Until then, every reader falls back to it. A follow-up removes that fallback.
- Rolling back to a version before #950 shows Launches stored since without their defaulted inputs' data, and archived Nodes without the inputs they hold by reference.
- Rolling back to a version before this change leaves Launches archived since without a pipeline on the canvas and with untyped `/state` outputs: the older readers know only the embedded `pipeline`.
- Snapshots expire only once migration `000035_pipeline_snapshots_used_ttl` is applied. Until then `clean_launches` warns on every run and `pipelineSnapshots` keeps growing.
- Lowering `keepDays` lets the TTL monitor delete a large backlog at once; Mongo spreads it over its 60-second passes.
