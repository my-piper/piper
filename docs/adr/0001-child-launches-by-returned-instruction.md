# Node scripts start Child Launches by returning an instruction, not by calling Piper

A node script starts a Child Launch by returning `{ __type: "launch", launches: [...] }`. The node handler starts the launch inside the backend and puts each child's state into the next run's payload as `children`. We chose this over two alternatives: calling Piper's public HTTP API with a user's `api-token`, and handing the Deno sandbox a short-lived, launch-scoped token plus an internal API. Both would open a credentialed path from untrusted script code back into the backend, and neither could set `parent`, guard recursion or propagate failures. Returning an instruction keeps `piper-deno` a stateless function runner with no Piper credentials, and reuses the `next`/`repeat` result model. Children are tracked by a script-chosen key that is reserved before the launch starts, so a retried node never starts a second, paid child.

## Consequences

- The `run` result shape `{ __type: "launch" }` and the `children` payload field are now a contract with node scripts in `piper-nodes`.
- A request may name `outputs` (#565): the child then finishes once those pipeline outputs have values, instead of every one fed by a Flow, and its remaining nodes are interrupted while its run stays `done`. An empty, unknown or unfed output fails the node before any child starts.
- A parent finds out a child finished only by re-running after its `delay`. Waking it when the child completes would be an extra, later optimisation.

## Amendment (2026-12-07): a Child Launch is readable through its parent

A Child Launch runs as its parent's launcher but belongs to its Deploy's Project, so someone who sees the parent through a shared Project (ADR 0012) used to get a 404 for its children. Now whoever may read a Launch may read its Child Launches, up to the depth limit (#753): `loadLaunch` follows `parent` up for `view`, and a list of one parent's children needs no other filter. Interrupting and deleting keep the launch's own rule. This shows the called Deploy's nodes and intermediate outputs to people using the parent, which its launcher could already see. The canvas links every node that started a Child Launch, a script node's included, read from the stored launches, which outlive the live state.

## Amendment (2026-12-22): a Child Launch may finish without an awaited output

A Child Launch with nothing left to run ends as `done` even when an output its caller awaits has no value (ADR 0035). The caller then reads it as finished, with that output's key missing.
