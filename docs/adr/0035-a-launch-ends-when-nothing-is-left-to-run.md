# A Launch ends when nothing is left to run

Agreed 2026-12-22 (#981). Amends ADR 0025: the sweep no longer ends every quiet Launch as `error`. Amends ADR 0001: a Child Launch may finish without an output its caller awaits. Implemented in #1090.

A Launch finishes when every Required Output has a value: the outputs its caller awaits, else every pipeline output fed by a Flow. A Pipeline that runs only some of its branches never sets them all. Its Nodes end without an error, nothing is left to run, and the Launch waits. After about 5.5 minutes it reads `stalled`, and about an hour after its last activity the sweep ends it as `error`. A caller that waits for such a Child Launch fails with it. In production every direct Launch of `violations-detector-v5` seen in a week ended this way with 6 of its 12 outputs set, and each raised `piper_launches_stalled` for about an hour.

"No job is queued and there is no error" can't tell such a Launch from a broken one. When a worker dies after a Node completed and before the next Nodes are planned, or BullMQ fails a job after its second stall, the Launch looks the same, but its work was lost.

The rule now:

- **A Launch keeps a list of its planned jobs** in its live state. A job is on it from before it is queued until it ends. The jobs of the Start Nodes are written together when the Launch is kicked. When a Node completes, the jobs of the Nodes that follow join the list in the same MULTI that writes the completion, and its own job leaves once they are queued. If a worker dies in between, the queue runs that job again, which finds the Node completed and leaves. A job that ends without running its Node (inputs or Flows not ready, already processed, not in a single-Node run) leaves the list too, and a retry joins before the job it replaces leaves. A repeat keeps its job.
- **Nothing is left to run when the list becomes empty.** The step that removes the last job sees that in its own MULTI, and ends the Launch.
- **A Launch with nothing left to run ends as `done`** with the outputs it has, even when a Required Output has no value.
- **A Launch that produced nothing ends as `error`**, at once, with the message "The launch ended without any output". It produced nothing when it has Required Outputs and no pipeline output at all was set; an output set to null counts as set. A Launch of a single Node, and one of a Pipeline with no output fed by a Flow, end as `done` when a Node completed, else as `error`.
- **Finishing early stays.** A Launch is still `done` as soon as every Required Output has a value, while other Nodes may run on.
- **The rule is the same for every Launch**: direct, from a Deploy, from an agent, a Child Launch, a single Node on the canvas.
- **Callers read the recorded run.** A calling Node and the MCP tools take a Launch recorded `done` as finished, besides one whose Required Outputs are all set while no run is recorded yet. The recorded run also wins over an error that comes after it (#1164). An output with no value is left out, as before. A script sees that its key is missing. A Deploy Node completes, and the Nodes fed only by that output don't run.
- **Lost work is never `done`.** A lost job stays on the list, so its Launch goes `stalled` and the sweep ends it as `error`, as before. Nothing plans the job again.
- **The sweep uses the same rule.** A quiet Launch whose list is empty lost only its record, when a worker died between the last job and the recorded run, so the sweep records what the rule says. One with jobs on its list is abandoned and ends as `error`.
- **A Launch without a list keeps the old rule.** The list is marked when the Launch is kicked, so an absent list is told from an empty one. This covers Launches that ran before the release.

The Launch page shows a pipeline output with no value on an ended Launch as not produced. No status and no field is added. A counter on the workers, by Project, counts the Launches that ended `done` with a Required Output unset.

## Considered

- **Keep the rule and name the outputs.** Only a Child Launch can name the outputs it awaits, and a named output can also never come.
- **A new status, such as `incomplete`.** It tells more, but filters, stats, MCP, the frontend and Grafana would all have to know it, and a skipped branch is no failure.
- **End as `error` at once.** Simpler, but a run whose Nodes all succeeded still shows as failed.
- **Warn in the editor or refuse at launch.** Whether a branch runs depends on the inputs, so it can't be decided beforehand.
- **Look for the Launch's jobs in the node queues**, as the stall gauges do (#1053). It needs no list, but it reads every node queue, and it would record a Launch that lost work as `done`.
- **Plan lost work again.** That could run a Node twice, which costs money with a paid provider.
- **Fail the caller when an awaited output never comes.** Stricter, but it breaks callers that name an output that is optional.

## Consequences

- A Launch that skips branches ends within moments of its last Node, frees its place in its Scope then, and no longer raises `piper_launches_stalled`. `stalled` now means work was lost or is long delayed.
- A branch that stops running after a change to a Pipeline no longer fails its Launches. Only the missing outputs and the counter show it.
- A Pipeline that rightly gives no output, such as a filter that rejects everything, fails in seconds instead of after an hour. It can give a null output to end as `done`.
- Every path that plans or ends a Node job must keep the list. A path that forgets to remove a job brings back the late `error`; one that forgets to add a job can end a Launch as `done` too early, so jobs are planned in one place.
- The live state and the queues are separate stores. A job is listed first and queued second, so a failure between the two leaves a listed job that never runs: an `error`, never a false `done`.
- During a rollout, a worker with the old code leaves its job on the list, so such a Launch falls back to the old behaviour. A rollback does the same. One narrow case differs: an old worker completes a Node, queues the next job without listing it, and dies before its own job ends. A new worker that runs that job again then finds the list empty and ends the Launch as `done` too early. We accept it for the minutes of a rollout.
