# Pipeline tests gate publishing

Agreed 2026-12-30 (epic #1147).

Amended by ADR 0041: on a locked Project only admins change the Test Cases.

A new pipeline version can break its callers, and nothing checked it before it went live: a Deploy Draft (ADR 0021) could only be tried by hand, with inputs typed as JSON and nothing saved. A Project now holds tests, and a Draft is published only when they pass. The epic delivers this in steps; this ADR records the whole decision, and each part applies once its issue is merged.

## Terms

- **Test Case**: saved inputs of a Project's pipeline with Checks on its outputs.
- **Check**: one assertion on one output.
- **Test Run**: one execution of Test Cases against a target, the saved Project or one Deploy Draft.

The glossary told authors to avoid "test run" for the Playground; it now means only this.

## Decisions

- **A Test Case belongs to the Project**, in its own collection (`testCases`), and the canvas and all its Drafts share it. It is not frozen into a Draft: one set is simpler to maintain. A Project holds at most 50, and there is no way to disable one.
- **A case must fit the pipeline when it is saved.** It holds a value for every required input, names only inputs and outputs that exist, and has at most one Check per output. A pipeline changes later, so a Test Run asks again for its target: a case that no longer fits fails with the reason and is never skipped.
- **Checks by output type.** `produced` for any type, and the only kind for image, image[], video, audio and archive; `equals`, `contains` and `matches` (a regular expression) for string; `equals` for boolean, integer and float; `equals` as a deep comparison for json. An output without a Check is ignored. The launch must also end as `done`, which alone doesn't say that an output was produced (ADR 0035).
- **Input files are Project Assets.** A file uploaded in the case editor is stored as an Asset, because artefacts expire (ADR 0036). A file a case takes from a launch or from the canvas is copied to the Project's Assets when the case is saved, byte for byte, and the case names the copy.
- **A case can be saved from a launch.** An ended launch of a Project offers "Save as test case" on its card and its page. The editor opens filled with the launch's inputs and a Check per output it produced: `equals` its value for a scalar or json, `produced` for media. The user names the case and adjusts the Checks; nothing is stored before that. The action is shown once the launch ended, for the Project's own runs only (not Deploy calls, Child Launches or test launches), and to whoever started the launch or an admin: the launch pages don't carry the user's access to the Project, so the route decides whether they may change its tests (403 for a Team viewer, and for a non-admin on a locked Project, ADR 0041). The route itself drafts from any ended launch of a Project whose tests the user may change.
- **A Test Run executes every case against one target.** A single case can run alone, but such a run never satisfies the gate. The backend owns the run and works on a copy of the cases taken when it starts. Launches start in-process, all at once, inside the Project's Scope (ADR 0034), with `calledVia: "test"`, and never through the public API: a Draft still refuses API tokens (ADR 0021). There are no retries and no timeout beyond the stalled-launch rule. One run per target at a time; it can be stopped.
- **A run sends every stored input.** It never borrows canvas values, so a pass on the canvas predicts a pass on a Draft, whose required inputs are strict (ADR 0037).
- **A result keeps its evidence**: the verdict of each Check, the actual scalar and json values, the error text and the launch id. Launches are deleted after `keepDays` (ADR 0024), so the verdict can't live in the launch. Generated media isn't copied.
- **The last N runs are kept per target**, N being one global setting (1–50, 5 by default). Runs of the canvas never evict those of a Draft. A new run deletes the older ended ones. The setting is "Keep test runs" in the Launches section of the admin Settings page, stored as `keepTestRuns` beside `keepDays` (ADR 0024); lowering it asks first, says how many runs go, and deletes them at once. Neither deletes a run in progress or the newest full run that wasn't stopped, which the gate reads.
- **Test launches are marked.** A Launch of a Test Case has `calledVia: "test"`: the Launches list and the Errors tab name it as a test, and it writes no `launch_runs` or `node_executions` row, so the Stats of a Project count only real calls. The Test Run keeps how each case ended. Its `node_runs` rows are kept: the time-limit suggestions learn from any run of a Node. A test launch doesn't set its Scope's limit (as a Draft test, ADR 0032).
- **Verdicts come from the launch's end.** The first recorded outcome of a test launch plans `record_test_result`, which judges the Checks on the outputs and closes the run after its last case. A periodic sweep (`sweep_test_runs`) plans what a lost job missed and fails a case whose launch is gone. Checks are judged by the output types the pipeline had when the run started. A `matches` Check has 500 ms: a pattern that backtracks without end fails it.
- **A run on a Draft** launches the Draft's frozen pipeline, launch request and Environment as a call of its Deploy would, with the case's inputs and the Draft's strict inputs, and records the Draft's address and `draftedAt`. Only a logged-in user starts it (ADR 0021). Saving the Draft again keeps its runs, shown as made on an older Draft; discarding or publishing it deletes them. It replaces the Draft's one-off test dialog and route.
- **The gate.** A Draft of a Project with Test Cases is published only when its latest full run was made against the same `draftedAt`, every case passed, and no case was added or edited since. Deleting a case doesn't make the run stale. A Project without cases isn't gated. Direct Deploy is refused for a Project with cases: its way live is a Draft. "Make current" isn't gated: it restores a version that was live. An admin may publish anyway, after a confirmation, and the Deploy version records it. Stopped runs don't count either: the gate reads the latest full run that wasn't stopped. Every version published from a Draft of a Project with cases keeps what the tests said: how many passed and when the run started, or that it was an override and in which state. A Draft shows the same state before it is published: passed, failed, not run, stale or running.
- **Around a Project.** Cloning copies the Test Cases, not the runs. Deleting a Project deletes both. The YAML export and import leave tests out.
- **Access.** Reading needs `view`, changing a case `edit` (on a locked Project only admins, ADR 0041), running `launch`.

## Considered

- **Freezing the cases into each Draft.** It would stop a failing case from being deleted to pass, but every Draft would carry its own copy to maintain. Whoever may publish is trusted, and the runs show what was checked.
- **Tests as calls of the public API with a token.** A Draft has no API on purpose (ADR 0021). Starting runs from CI can come later, on top of the same runs.
- **Gating direct Deploy by a passing canvas run.** The canvas fills missing inputs from its own values and a Deploy refuses them, so a canvas pass doesn't prove the deployed behaviour.
- **Automatic retries.** They hide instability and multiply provider cost. A flaky case is rerun, or an admin overrides.
- **A "disabled" switch on a case.** A quiet way around the gate; deleting is at least visible.

## Consequences

- A Deploy Node in a tested pipeline starts an ordinary Child Launch of its Deploy: that launch counts in the Deploy's Stats and sets its Scope's limit, as any call of the Deploy does.
- A run can't stay running for ever: a result that can't be read fails its case on the job's last attempt, and the sweep fails a case whose launch is lost or stalled five minutes into the run. A case whose launch could not start names no launch.
- Test launches call real providers and take the Project's Scope slots, so a large suite can delay production calls of a Project with a low limit.
- A pass doesn't cover what changes after it: a Global Variable a Project binds, or the Deploy a Deploy Node calls.
- Text from a model rarely repeats exactly: `contains` and `matches` exist for it, and `equals` suits deterministic outputs.
