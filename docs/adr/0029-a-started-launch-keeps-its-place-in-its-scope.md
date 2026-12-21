# A started Launch keeps its place in its Scope until it ends

Agreed 2026-12-19 (#990). Amended by ADR 0031: a waiting Launch's heartbeat lasts 150 s, and a freed slot wakes the next Launch instead of each one polling every few seconds.

A Deploy's Scope lets at most `maxConcurrent` of its Launches run at once. Its Launches stand in one Redis list in launch order, and the first `maxConcurrent` live ones may run. The list has no expiry. An entry is removed when its Launch ends (`leaveScope` on finish and interrupt), or lazily, when a waiting Launch reads the list (`scopeQueue`) and finds it dead.

Dead used to mean one thing: the Launch has no heartbeat (`launch:<id>:heartbeat`, 30 s). The heartbeat is written by `run_launch` while the Launch waits, and by a Node while it runs. A started Launch whose Nodes all wait for more than 30 s has none: a Repeat or Next delay, a retry, a job held by a queue's limiter. That includes a Deploy node between polls when a poll ran long. The scope then dropped it while it still ran, admitted one Launch more than `maxConcurrent`, and its `leaveScope` at the end did nothing.

The rule now:

- **A Launch that has not started keeps its place by its heartbeat.** `run_launch` beats on each pass while the Launch waits, and the join writes one too (#978). Without it the Launch leaves the list as `lapsed`. A waiting Launch that was dropped rejoins at the end.
- **A started Launch keeps its place until it ends, however long its Nodes wait.** Started means indexed in `launches:running` and not over. Its heartbeat is not read.
- **A Launch that is over leaves on the next read, whether started or not.** Over means interrupted, its run recorded, or its live state expired. This is the same check that `running()` uses to clean the running index (`overChecks` and `isOver` in `live-state.ts`). Every ending already removes the Launch from that index in its own MULTI (`interrupt`, `markRunRecorded`, `abandoned`). So when its `leaveScope` was missed, after a failed interrupt or for an abandoned Launch, the entry leaves as `ended`.

`piper_launch_scope_dropped_total{reason}` counts the drops on a worker:

- `lapsed` rising means waiting Launches die before their turn, or the `run_launch` queue runs more than 30 s behind; those Launches rejoin, counted by `piper_launch_scope_rejoined_total`.
- `ended` rising means an ending path missed its `leaveScope`.

## Considered

- **Count planned work as alive.** A Launch would also be alive while its `active-until` or a Node job's due time lies ahead. That data exists, but a job that waits in a busy queue past its due time plus 30 s still loses the place, so "however long its Nodes wait" would not hold.
- **A periodic beat for every started Launch.** It adds a moving part that writes for every running Launch. It also can't tell a Launch that waits from one whose work was lost, so it would keep the place for that one forever, unless it had a timeout of its own.

## Consequences

- A started Launch whose Node job was lost has no further work, and nothing ends it. This happens when BullMQ failed the job after a second stall, or Redis lost the job. Such a Launch holds its place until it is abandoned. Abandoning needs one hour without activity. Then `sweep_launches`, which runs every five minutes, plans an archive job, and a worker abandons the Launch, so a busy queue or a failed plan makes it later. The Scope admits one Launch fewer meanwhile. It does not admit one too many.
- A started Launch is never read as lapsed, so `lapsed` counts only Launches that have not started.
