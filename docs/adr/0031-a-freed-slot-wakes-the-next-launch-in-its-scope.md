# A freed slot wakes the next Launch in its Scope

Agreed 2026-12-21 (#1006, #1011). Amends the heartbeat of a waiting Launch in ADR 0029.

A Launch waiting for its turn in its Scope keeps one `run_launch` job. That job used to look at the Scope again every 6–8 s (every 10 s past the part of the list it reads), and each pass beat the Launch's 30 s heartbeat. Every pass takes a token of the queue's one rate limiter, which every Launch's first pass, Child Launches included, also needs. On 2026-12-21 about 1,500 Launches waited in one Scope. Their re-checks used up the limiter within about a second of each window, so every other start waited behind them. Child Launches of the busy Scope waited too, which held its slots longer, so the backlog fed itself.

The rule now:

- **A freed slot wakes the Launch whose turn came.** A Launch's `run_launch` job has the id `run-<launch>` (`runLaunchJobId` in `packages/launches/scope.ts`). When a Launch leaves its Scope (`leaveScope` on finish and interrupt), the Scope is read again. Each live Launch among the first `maxConcurrent` that has not started is woken: its job loses its priority and is promoted from delayed, so it runs now. A read that drops `ended` or `lapsed` Launches wakes the same way, because an abandoned Launch never calls `leaveScope`. A wake that fails only leaves the Launch to look again by itself.
- **A wake that finds its job running leaves a mark.** A job that is running is not delayed, so promoting it does nothing. Its pass may have read the Scope before the slot was freed and be about to wait a minute. The wake therefore first sets `launch:<id>:woken` (30 s). The pass clears that mark before it reads the Scope. After moving its job back to delayed, it takes the mark again: if it is there, the pass promotes its own job.
- **A waiting Launch looks again by itself only every minute** (60–65 s). This only catches one that a wake missed.
- **A waiting Launch's heartbeat lasts 150 s**, 2.5 times that minute, so one late pass does not drop it from its Scope. The join and `run_launch` write it (`beatWaiting`). A Node's heartbeat keeps its 30 s, and a started Launch's heartbeat is not read (ADR 0029).
- **A Launch's first pass goes ahead of re-checks.** It is planned with no priority. A re-check sets its job to a low priority before it waits, and BullMQ takes jobs without a priority first (#1010).
- **A job planned before this rule** has an id that no wake can find. It keeps the old 6–10 s delays until it starts. Remove that branch once none is left.

## Considered

- **A delay that grows with the position in the Scope.** This is simpler, but each slot handoff still waits up to one delay, so a Scope of short Launches drains far below `maxConcurrent` per Launch duration.
- **A separate queue for re-checks** with its own limiter. It needs a second worker binding. The priority keeps first passes ahead on the same queue.
- **A waiting Launch is alive while its job exists.** The Launch live state would then read BullMQ's keys, so this mixes the two stores. The longer heartbeat keeps the check inside the live state.
- **Keep the 30 s heartbeat and beat every waiting Launch from a periodic job.** This brings back a per-Launch periodic cost, which ADR 0029 rejected for started Launches.

## Consequences

- A waiting Launch whose job was lost holds its place for up to 150 s instead of 30 s before it is dropped as `lapsed`.
- A Scope with N slots and Launches of duration D drains at close to N/D. A handoff takes one wake, not one poll.
- With about 1,000 Launches waiting, the re-checks cost about 16 passes a second instead of about 140, and none of them is ahead of a first pass.
- `piper_launch_scope_dropped_total{reason="lapsed"}` rising now means the `run_launch` queue runs more than 150 s behind, or waiting Launches die.
