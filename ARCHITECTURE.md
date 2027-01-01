# Architecture

Piper is a visual AI pipeline builder. Users design pipelines of nodes on a canvas, run them in a playground, and deploy them as HTTP APIs. A pipeline is a JSON/YAML document; each node carries its own JavaScript `run` function, which is executed in a remote Deno sandbox at launch time.

This document describes how the system is put together. For setup and commands see `README.md` and `CLAUDE.md`.

## System overview

```
                         ┌──────────────────────── nginx (:80) ────────────────────────┐
                         │  /            → frontend (Angular dev server / static build) │
                         │  /api         → server.ts                                    │
                         │  /socket.io/  → sockets.ts                                   │
                         │  /oauth       → oauth.ts                                     │
                         │  /mcp         → mcp.ts (MCP for AI agents)                   │
                         │  /xyz/        → imgproxy                                     │
                         └──────────────────────────────────────────────────────────────┘
                                   │                    │
                     HTTP (REST)   ▼                    ▼  socket.io (rooms)
                          ┌──────────────┐      ┌──────────────┐
                          │  server.ts   │      │  sockets.ts  │◄──── Redis pub/sub adapter ◄── notify()
                          └──────┬───────┘      └──────────────┘                                  ▲
                                 │ plan jobs                                                     │
                                 ▼                                                               │
   ┌───────────┐   BullMQ   ┌──────────────┐  HTTP   ┌───────────────┐                           │
   │ periodic  │──────────► │  worker.ts   │───────► │ Deno sandbox  │                           │
   └───────────┘   (Redis)  │  (jobs/)     │         │ (piper-deno)  │                           │
                            └──────┬───────┘         └───────────────┘                           │
                                   │ ────────────────────────────────────────────────────────────┘
          ┌────────────────────────┼────────────────────────┬─────────────────────┐
          ▼                        ▼                        ▼                     ▼
   ┌────────────┐          ┌──────────────┐          ┌────────────┐        ┌────────────┐
   │   Redis    │          │   MongoDB    │          │   Kafka    │──────► │ ClickHouse │
   │ live state │          │ durable data │          │  streams   │ Kafka  │ analytics  │
   └────────────┘          └──────────────┘          └────────────┘ engine └────────────┘
                                                                          + S3 (assets, artefacts, outputs)
```

## Repository layout

| Path | Contents |
|---|---|
| `backend/` | Node.js/TypeScript backend: all server-side processes share this codebase |
| `frontend/` | Angular 22 SPA, English only, served at `/` |
| `frontend/src/ui-kit/` | Legacy UI components and styles, being replaced by Taiga UI (#92) |
| `migrations/` | Mongo (JSON index definitions) and ClickHouse (SQL) migrations |
| `tools/compose/` | Local infra: docker compose and nginx config |
| `devops/docker/` | Production Dockerfile (single image for every backend process) |
| `misc/` | Sample node YAML and Redis maintenance scripts |

## Backend processes

One codebase, several entrypoints. Each runs with `node --import=tsx <entry>.ts`; there is no compile step.

| Entrypoint | Role |
|---|---|
| `server.ts` | Express REST API (`/api/**`). Also serves the built frontend: it serves the built files at `/` and the app's `index.html` for any other `GET` outside the reserved prefixes (`/en/` and the old locale prefixes answer 301 to the path without the prefix, ADR 0028), and injects runtime config into `window.PRERENDER` (captcha, auth features, URLs). |
| `worker.ts` | BullMQ consumers and their composition root (ADR 0013): it binds each queue to the handler its `jobs/` module exports. Worker groups (`process_rapid_nodes`, `run_launches`, `set_launches_io`, …) map to one or more queues (the `Workers` map in `workers.ts`); `-w` selects the groups. Has graceful shutdown (120s) and an optional `/health` endpoint. |
| `sockets.ts` | socket.io server. The handshake must carry a user or API token in `auth` (`{ token }` or `{ apiToken }`, `packages/sockets/authenticate.ts`). Clients then `join_room` / `leave_room`; a join is allowed only for the caller's own `user:<id>` room, a `launch:<id>` room of a launch they may see, and the `packages` room for admins (`packages/sockets/authorize-room.ts`, names in `consts/rooms.ts`). A join is acknowledged with `{ ok }` or `{ error }` (`packages/sockets/join-room.ts`); the frontend then reloads the launch state, since socket events are delivered at most once and never replayed. |
| `periodic.ts` | In-process scheduler (bottleneck): checks node package updates, applies the Launch retention (ADR 0024): deletes Launches older than its days that ended or lost their live state, with their artefacts and archived Nodes, keeps the TTL index of the pipeline snapshots at a day past that (ADR 0027), and keeps the TTL of the ClickHouse detail tables and run metrics (`launch_runs`, `node_executions`) on the same days; sweeps Launches (ADR 0025): archives ended ones whose archive was missed, ends those abandoned for an hour, and drops the archived Nodes of Launches deleted meanwhile. |
| `oauth.ts` | Sign-in through Google / Yandex (passport) and OIDC single sign-on (`openid-client`, see `docs/sso.md`), separate express app. |
| `metrics.ts` | Prometheus `/metrics` endpoint (`api/metrics/server.ts`): process metrics, the `piper_queue_*` gauges of the node queues and `run_launch` (concurrency, rate limiter max and window, active, oldest waiting, stuck; label `queue` = BullMQ queue name, measured per scrape in `packages/monitoring`) and BullMQ's own queue metrics. |
| `mcp.ts` | MCP server for AI agents (ADR 0015, `api/mcp/server.ts` on the services in `packages/mcp`): stateless Streamable HTTP at `/mcp` (the caller's own Deploys) and `/mcp/:prefix/:slug` (one Deploy) that offers Deploys as tools and waits for their launches (`waitForLaunch`, `MCP_CALL_TIMEOUT`, `MCP_POLL_INTERVAL`, at most `MCP_MAX_BLOCKED` waiting calls per process); authenticated by the user's API token (`Authorization: Bearer` or `api-token`). Serves `piper_mcp_*` metrics on its own `/metrics` and the health probes (`/livez`, `/readyz` on mongo and redis, `/health`), all without a token and for internal scraping only: only `/mcp` and `/mcp/…` may be routed publicly. The launch control tools follow in #512. Contract: `docs/backend-http-contracts.md`. |
| `registry.ts` | Package Registry: serves uploaded node package code read-only from a private S3 bucket to Deno, with optional bearer authentication (`REGISTRY_TOKEN`; empty or unset disables authentication). Internal network only. |
| `chrome.ts` | Puppeteer-controlled Chrome service (used by browser-automation nodes). |
| `cli.ts` | commander CLI: users, environment, modules, workers, schemas, migrations, debug. |

Any process can push events to browsers: `notify(room, event, payload)` from `app/io` emits through the socket.io Redis adapter, so workers do not need a socket connection of their own. Build the room with the helpers in `consts/rooms.ts`. A launch's node and pipeline events go to its launch room always; `options.notify: false` (Deploy and MCP calls, and their Child Launches) mutes only the launching user's `pipeline_done` toast (#617).

## Backend code organization

```
backend/
  api/<area>/        route modules; importing the file registers its routes (api/oauth, api/registry and api/mcp serve the oauth, registry and mcp processes)
  app/               singletons: api (express), mongo, queues, streams, s3, storage, ajv, cli, nocodb
  consts/            env-derived config; consts/redis.ts holds the Redis keys outside a launch's live state
  models/            class-transformer models (+ models/jobs for queue payloads)
  packages/          domain logic (launches, deploy, deno, nodes, node-packages, pipelines, environment, users, oauth)
  jobs/              BullMQ job handlers, exported as functions and bound to their queues in worker.ts
  periodic/          periodic tasks
  schemas/           JSON Schemas (source of truth for the pipeline spec) + compiled.json
  utils/             http (handle/guards), node I/O conversion, redis value codecs, files, media
```

### Request handling
- `server.ts` imports every `api/<area>/index.ts`; each route file calls `api.get/post/...` on the shared express instance.
- Handlers are wrapped in `handle(({ currentUser }) => async (req, res) => result)` from `utils/http.ts`. It:
  - authenticates the caller from the `user-token` (JWT) or `api-token` header (API Tokens are looked up in the Mongo `apiTokens` collection, ADR 0018);
  - serializes the returned value;
  - maps `types/errors` (`DataError`, `NotFoundError`, `UnauthorizedError`, `TooManyRequestsError`, …) to HTTP statuses.
- Authorization is done with explicit guards inside handlers: `checkLogged`, `checkAdmin`, `checkEditor`, `checkRoles`.

### Models and serialization
Every boundary (HTTP, Mongo, Redis, queues, Kafka, Deno) goes through `class-transformer` via `utils/transform` (`toInstance`, `toPlain`, `mapTo`, `validate`). Models in `models/` declare their shape with `@Expose` / `@Type`; maps such as `pipeline.nodes`, `pipeline.flows` and `node.inputs` are real `Map`s once instantiated.

## Data stores

| Store | What lives there | Access |
|---|---|---|
| **MongoDB** | Users, projects (each embeds its pipeline), deploys, launches (the history: a summary inserted at launch, with errors, a reference to its pipeline in `pipelineSnapshots` (one per distinct pipeline, ADR 0027) and one `launchNodes` document per Node archived when it ends, ADR 0025), launch artefacts, node catalog (`nodes`), node packages, assets, comments | `app/mongo.ts` (one typed collection per entity) |
| **Redis** | Everything about a *running* launch: the launch document, node inputs/outputs/state/status/progress/logs/jobs, flow completion sets, processing locks, heartbeats, pipeline outputs and errors, scope queues, and the indexes of running launches, active scopes and scoped launches with no Node started yet that the `metrics` app reads for its runtime gauges (these never expire: entries leave on finish or interrupt, and the reader drops those whose launch expired). Also deploys (the hot copy used by the deploy API), global and per-user environment, API tokens. Also the BullMQ backend and socket.io adapter. | `app/redis`; a launch's keys only through `packages/launches/live-state` (layout in its `keys.ts`; they expire after the Launch retention's days, `launchExpired()`, 7 by default, ADR 0024, and 10 minutes after the Launch is archived to Mongo, ADR 0025), other keys in `consts/redis.ts` |
| **Kafka** | Append-only event streams: `pipeline.messages`, `pipeline.errors`, `pipeline.metrics.outputs`, `pipeline.metrics.finished` | `app/streams.ts` (`app/stream`) |
| **ClickHouse** | Analytics tables fed from Kafka by `Kafka` engine tables plus materialized views (see `migrations/clickhouse`) | `app/clickhouse` |
| **S3** | Uploaded assets, launch artefacts, pipeline outputs (separate buckets, resolved by `app/storage.ts`) | `app/s3.ts`, `app/storage.ts` |

## Pipeline model

A **pipeline** (`models/pipeline.ts`, `schemas/pipeline.json`) has:
- `nodes: Map<id, Node>` — each node has typed `inputs`/`outputs`, a JavaScript `script` exporting `run`, an `execution` class, an optional `environment` (variables with a scope), a catalog entry, and an `isolated` mark;
- `flows: Map<id, NodeFlow>` — edges `from.output → to.input`, with a `mode` (`wait` by default, or `move`) and an optional `transformer` (`json` path extraction, `array` index);
- `inputs` / `outputs` — pipeline-level I/O. Input flows feed node inputs; output flows collect node outputs;
- `start.nodes` — entry nodes planned when a launch starts.

I/O values are typed (`boolean`, `integer`, `float`, `string`, `string[]`, `json`, `image`, `image[]`, `video`, …). They are stored in Redis as strings via `utils/redis.ts` (`toRedisValue` / `fromRedisValue`; arrays are `|`-joined).

**Projects** wrap a pipeline with a default `launchRequest`, an environment and metadata. A project is visible only to its owner (and admins); other users run its pipeline through a Deploy (ADR 0008). **Node packages** (YAML, validated by `schemas/node-package.json`) publish reusable nodes into the `nodes` catalog. They can be imported from a URL and are checked for updates periodically.

### Sandbox isolation
Nodes are not signed and their scripts and environment scopes are not checked on save (ADR 0007).
- A node runs with `isolation: "none"` (a worker in the Deno server's shared process) unless it carries `isolated: true`, which runs it with `isolation: "process"`.
- A Node Definition can carry `isolated`, and nodes placed from it copy it; the "Run isolated" switch on the node's Design panel sets it per node in a pipeline.

Environment variables are resolved per node in `packages/environment/node-environment.ts` (ADR 0009). For each name the node declares, the Project's own value wins (`env.scope` = `pipeline`); otherwise the value is read from the Global Variable the Project binds the name to: the one named in `environment.bindings`, else the one of the same name (`env.scope` = `global`). A missing Global Variable leaves the name unset.

The Global Environment (`/api/environment`, page `/environment`, CLI `env`; any signed-in user reads it, admins write it) lives in Redis and is read live, so changing a value reaches every Deploy at once. The Project Environment (own values and bindings) is frozen into each Launch and Deploy, and saving a Project drops entries no node declares (`packages/environment/prune-environment.ts`). Secrets are stored encrypted (`packages/environment/crypt-environment.ts`) and masked in API responses.

## Launch lifecycle

```
POST /api/projects/:id/launch          POST /api/[:prefix/]:slug/launch (deployed API)
            │                                       │  (deploy read from Redis)
            └───────────────┬───────────────────────┘
                            ▼
            packages/launches/launching.ts  run()
            • seed NODE_INPUT keys from request / defaults / pipeline input flows
            • upload data-URI images & videos to S3
            • insert launch summary in Mongo, full launch JSON in Redis
                            │
            project scope? ───yes──► push to scope list ► queue run_launch
                            │                                   │ jobs/run-launch.ts:
                            no                                  │ wait until position < maxConcurrent
                            │                                   │ (a started launch keeps its place
                            │                                   │  until it ends, a waiting one by its
                            │                                   │  heartbeat; ended and lapsed ones are
                            │                                   │  dropped, a dropped waiting one joins
                            │                                   │  again, an interrupted one stops
                            │                                   │  waiting; ADR 0029). A leaving
                            │                                   │  launch wakes the next one's job
                            │                                   │  (run-<launch>); a waiting one
                            │                                   │  looks again by itself every
                            │                                   │  minute, behind first passes
                            │                                   │  (ADR 0031). The scope and its
                            │                                   │  maxConcurrent are the Project's,
                            │                                   │  read at launch; saving it sets
                            │                                   │  the limit and a raise wakes those
                            │                                   │  that fit (ADR 0032, ADR 0034)
                            ▼                                   ▼
                          kick(): plan start nodes (or request's inclusive nodes)
                            │
                            ▼
            packages/nodes/plan-node.ts → queue by node.execution
              rapid      (concurrency 50, sandbox timeout 3s)
              regular    (40, 20s)
              deferred   (20, 60s)
              protracted (30, 300s)
                            │
                            ▼
            jobs/process-node → packages/nodes/run-node.ts
```

### Node processing (`packages/nodes/run-node.ts`)
`jobs/process-node/process-node-handler.ts` only calls `runNode` with the sockets to notify (`notifier.ts`) and takes the ended job off the Launch's planned jobs.

1. Bail out if the launch was interrupted, the node already holds the *processed* lock, or the node is outside the request's `inclusive` set.
2. For each incoming `wait` flow, require its id in the `NODE_FLOWS` set. Otherwise exit; an upstream node will plan this node again.
3. Read inputs from Redis, check required inputs, and convert them.
4. Take the *processing* lock and start a launch heartbeat (Redis key + `launch_heartbeat` event every 10s). The lock has one owner (#616): the job takes it atomically (`SET NX`) with a token of its own run, and only the winner marks the node `running`. It lasts 20 s (`NODE_PROCESSING_TIMEOUT`), and each heartbeat extends it while the run still owns it, so a run of any length keeps it while a crashed run's lock lapses on its own. A run extends and releases only a lock that holds its own token, never another run's. A job that finds the lock taken does not run the node and does not drop its trigger: it plans a retry on the node's queue, due in 10 s, with the BullMQ `jobId` `<launch>-<node>-retry-<holder token>` (`packages/nodes/retry-node.ts`; BullMQ adds no job whose id it holds, so the jobs that meet one run share one retry, and the retry is removed when it finishes so its id never swallows a later one). The retry that finds the same run still going delays itself again; once the lock is free it runs the node (or finds it processed). The lock is held, and kept by the heartbeat, until the outcome is applied (step 6), so a job that comes while a completion writes the processed marker finds the node still running; the run releases its own lock after that, also when it throws (the queue then retries or fails the job). If the first heartbeat, taken before the run, finds the lock no longer the run's (a stall let it lapse), the run does not execute the node and plans a retry instead. If it loses the lock later, during the run (renewals failed for longer than the lock lasts), its outcome is dropped (#623): `nodeCompleted`, `nodeRepeats` and `nodeFailed` take the run's token and write only while the lock still holds it, checked in one step with the writes (a guarded batch, `execIf` of the live store: in Redis one MULTI that reads the guard keys and runs each write as a Lua script that checks them first; it relies on Redis 7.2 or later, which reads the clock once per transaction, so a guard key cannot expire between the reads and the checks). A run whose outcome was refused writes none of the guarded state (status, outputs, Flows, processed marker, repeat state and due time; the Child Launches it started stay under the node, where the next run finds them, and its run metrics are still sent), plans no downstream node, sends no `node_done`/`node_gonna_repeat`, and does not fail its job with its error either; it logs a warning, returns `NODE_LOCK_LOST` and, like a job that found the node held, plans a retry, which waits for whichever run holds the lock now (or finds the node processed). There is no `stalled` handler.
5. Run the node (`packages/nodes/execute-node.ts`): call the Deno service (`packages/deno/execute.ts` → `DENO_URL`) with `{ script, fn: "run", payload: { schema, inputs, state, env }, timeout, isolation }`. A Run Deploy node (`source: deploy`, ADR 0011) skips this call: `runDeployNode` (`packages/nodes/deploy-node.ts`) returns the result a script would — `launch` for its one child on the first run, `repeat` while the child runs, `next` with the child's outputs — and is always planned on the `rapid` queue (`processQueue` in `packages/nodes/plan-node.ts`). Either way the run comes to a **Node Outcome** (`packages/nodes/outcome.ts`): `launch`, `repeat`, `next` or `error`; anything thrown and any result of unknown `__type` is an `error`. Logs from the run are appended to `NODE_LOGS`.
   - **Sandbox unavailable.** When the sandbox, not the script, is why the call failed, `execute` throws `SandboxUnavailableError` (`types/errors.ts`) and no outcome is made. The causes are a refused or reset connection (a restart), a 502/503/504 (a proxy, or a replica draining on SIGTERM), the client timeout (piper-deno's 30 s load limit plus the script's timeout plus 15 s) and a 422 `SANDBOX_NOT_READY` (loading went past the load limit). `waitForSandbox` (`packages/nodes/sandbox-wait.ts`) then delays the same job (`moveToDelayed` and `DelayedError`, so no attempt is used), first after 2 s and then twice as long each time, up to 30 s. It writes a log line and sends `node_sandbox_unavailable` (not after an interrupt). The node stays `running` meanwhile, so its launch can still be stopped. A successful run clears the wait, so a later outage in the same job (a repeat) gets a window of its own. After 10 minutes from the first failure the node fails with the error, like any other error outcome. Node execution is therefore at-least-once: a script the sandbox dropped runs again from the start.
6. Apply the outcome in one step (`packages/nodes/apply-outcome.ts` `applyOutcome`), which also records the run metrics (`packages/launches/run-metrics.ts`) once:
   - **`launch`** — start the Child Launches (ADR 0001), then repeat.
   - **`repeat`** — save `state` and `progress`, then reschedule the same job with a delay. BullMQ needs a processor that delays its own job to throw `DelayedError`; `applyOutcome` is the one place in applying an outcome that does (the other is a retry that waits for a running node, step 4).
     A repeating node runs again only from that job, so it has one repeat chain (#622): `nodeRepeats` records the job (`NODE_REPEAT_JOB`) in its guarded batch, and while it is recorded `nodeStarted` gives the free lock to no other job. A job planned meanwhile (an upstream trigger, a kick, a retry) does not run the node and returns `NODE_REPEAT_PENDING`; its inputs are in the live state already (the upstream completion wrote them, and as a rerun it also cleared the node's state), and the repeat reads them when it is due, since every run reads its inputs and state at run time. A job that meets a run in flight still waits for it as a retry (step 4), and meets the repeat afterwards unless the run completed the node. The lock is taken only while the record read just before still holds (a guard in one step with the take), so a repeat recorded in between is never missed. The record goes when the node completes (`nodeCompleted`) or its job fails for good (`nodeFailed`, exhausted or fatal, with that job's id: another job's failure leaves it), and when its job ends without running the node again: a job that planned a retry instead (it met another run, its lock lapsed, or it lost its outcome) passes the record on to that retry (`passRepeat`, a compare-and-set from its own job id, written after the retry is planned), and one that found its flows or inputs not ready gives it up (`repeatEnded`). A failed attempt that BullMQ retries keeps it: the retry is the same job. An interrupt leaves it, as no job runs a node of an interrupted launch.
   - **`next`** — `packages/nodes/complete-node.ts` handles the outputs and plans follow-up work:
     - convert the outputs (media may be re-uploaded to S3) and store them in `NODE_OUTPUTS`;
     - optionally queue an artefact save;
     - set the processed lock (unless `behavior` is not `normal`) and optionally reset inputs;
     - mark every outgoing flow done in the target's `NODE_FLOWS`. When the node gave the flow's output, also clear the target's status/state/progress/processed lock and plan the target, and write the value the flow's transformer gives (`packages/nodes/flow-value.ts`) into the target's `NODE_INPUT`. A transformer can give no value (a missing JSON path, an unfitting type): then the target is planned without that input;
     - plan any explicit `kicks`;
     - write matching pipeline outputs (`PIPELINE_OUTPUT`), queue `set_launch_output`, and send an output metric.
   - **`error`** — record the failed run and rethrow, so BullMQ retries or fails the job.
7. When every pipeline output fed by a Flow is filled (`packages/launches/finished.ts`, counted once per output), the launch is finished:
   - remove it from its scope queue (`packages/launches/scope.ts`, which also decides a waiting launch's turn for `run-launch`);
   - send a `finished` metric and the `done` launch run;
   - notify the user with `pipeline_done`.
8. When a job has ended for good, whatever it returned, it leaves the launch's list of planned jobs (`launch:{id}:planned-jobs`, ADR 0035), and the step that removes the last one ends the launch (`packages/launches/end-launch.ts`): `done` with the outputs it has, even when a required one has no value, or `error` with "The launch ended without any output" when it set none. A launch that gives no output by design (a run of single nodes, or no output fed by a Flow) is `done` once a node completed. Whichever path finds the end of a launch (its outputs, nothing left to run, a failure, an interrupt, the sweep of abandoned launches), `launchEnded` in `packages/launches/launch-ended.ts` applies what follows from it in one order: the outcome claimed, its place in its scope given to the next launch, the status stored, the archive and a test verdict planned, `launch_ended` and the `launch_runs` row sent, and a completion announced.
   - Every node job has an id made before it is queued (`nodeJobId` in `packages/nodes/plan-node.ts`), so it is listed first and queued second. `kick` lists all the first jobs in one step, with a marker that tells an empty list from an absent one, and `nodeCompleted` lists the jobs that follow in the batch that writes the completion. A job leaves only after everything it plans was planned.
   - A repeat, a sandbox wait and a BullMQ retry are the same job and keep it listed; a planned retry (step 4) is listed before the job it replaces leaves.
   - A lost job (a worker died before queueing it, or the queue failed it as stalled) stays listed, so its launch goes `stalled` and the sweep ends it as `error`. When the list is empty and only the record was lost, the sweep records what the rule says, at the launch's last sign of activity.
   - A launch kicked before jobs were listed has no marker and ends by step 7 or the sweep only.

Failures go to `process-node-error.ts`, the BullMQ `failed` hook, which calls `applyFailure` in `packages/nodes/apply-outcome.ts`. The hook runs after the run released its lock, so it holds none (#623). The handler hands it the failed run's token (kept for the thrown error in `packages/nodes/failed-runs.ts`: BullMQ emits `failed` in the same worker with the very error the processor threw), and the winner of each lock is recorded as the node's last run (`NODE_LAST_RUN`, set by `nodeStarted`). The failure then lands only while no run holds the lock and no later run took it since; when a later run started, or even completed, the node in between, that run decides and the failure is dropped whole (nothing below happens). A failure with no known run (the job failed before it took the lock, or the queue found it stalled and failed it with an error of its own) lands while no run holds the lock. A run that lost its lock during the run never gets here: it drops its error itself (step 4).
- sets the node status to `error` and emits `node_error`;
- writes to the `pipeline.errors` stream;
- after the final attempt, writes the error into the launch errors and records the `error` execution and launch run;
- then stops the failed launch with `launching.interrupt` (#580): its other branches stop at their next job, its Child Launches are interrupted and its place in the scope goes to the next launch. The `error` run stays, as the first recorded run wins, and whoever awaits the launch reads its errors before the interrupt, so it reads failed.

`FatalError`, `TimeoutError` and `MemoryLimitError` (thrown inside node scripts or by the sandbox) are not retried: the error is recorded and the job is removed. Other errors go through BullMQ retries and are reported to Sentry.

Interrupting a launch (`launching.interrupt`, recursive over its Child Launches) sets `LAUNCH_INTERRUPTED` and plans a `record_launch_interrupted` job, which records the interrupted executions and launch run: the API server that interrupts has no Kafka producer.

Every caller of `launching.interrupt` passes an Interrupt Cause (`models/interrupt-cause.ts`, #980), and the recursion gives the children the one that follows from it (`parent_failed`, `parent_finished` or `parent_interrupted`). The same batch that sets `LAUNCH_INTERRUPTED` sets `launch:{id}:interrupted:cause` with `SET NX`, so the first cause stays. A run recorded `interrupted` carries it as `interruptCause`: on the launch document next to `status`, in the `pipeline.runs.launches` message, in the `launch_runs` column and in `launch_ended`. A failed launch (`failed`) and a Child Launch that finished on its awaited outputs (`outputs_awaited`) are interrupted too, but their run was recorded `error` or `done` first, so their cause stays in the live state.

In the same live-state batch the interrupt marks every node whose status is `running` (mid-run, repeating, or waiting on a Child Launch) `stopped`, and `launching.interrupt` sends `node_stopped` to the launch room for each, so the canvas re-reads their status. **Stopped wins** (#615): once the launch is interrupted no status write lands, because each one (`nodeStarted`, `nodeCompleted`, `nodeFailed`, and the status clear of a rerun) checks `LAUNCH_INTERRUPTED` in one step with the write (a Lua script in `redis-store.ts`). A run in flight that completes or fails later keeps the node `stopped`; that holds for the run that still owns the lock, while one that lost it writes nothing at all (step 4). The canvas shows a launch with a stopped node and none running as Stopped (a failed node still wins: a fatal error interrupts the rest), derived from the node statuses so it survives a reload.

A launch's status in the lists (`packages/launches/launch-status.ts`, #579) is its recorded run status (`done`, `error`, `interrupted`), from the live state and then the status stored on the launch document (ADR 0025); `endedAs` in `packages/launches/launch-outcome.ts` holds that rule, also for a caller that waits for a launch, for child launches and for the MCP reports, so a node that fails after the launch was recorded `done` changes none of them. Before that a list shows it as `running`, or `stalled` once it gave no sign of activity for `LAUNCH_STALLED_GRACE_S` (300 s) past `launch:{id}:active-until`. Heartbeats, planned node jobs, repeats and retries move active-until to 30 s after them (after the job is due); the runtime gauges count the same `stalled` launches. Recording the run also sends `launch_ended` to the user's room, whatever `options.notify` says.

Workers never hold launch state in memory; everything lives in Redis. This lets any worker pick up any node, and lets nodes re-plan each other freely. Idempotency comes from the processing/processed locks: one run at a time owns a node's processing lock (step 4), and a processed node does not run again before a rerun.

### Side-effect queues
These run in the `set_launches_io` worker group and similar, so node processing stays fast:

| Queue | Job | Effect |
|---|---|---|
| `set_launch_inputs` | `jobs/set-launch-inputs.ts` | Persist launch inputs to the Mongo launch, emit `set_inputs` |
| `set_launch_output` | `jobs/set-launch-output.ts` | Build output data (`PIPELINE_OUTPUT_DATA`), insert into `launchArtefacts`, update the Mongo launch, emit `set_output` |
| `save_node_artefacts` | `jobs/save-launch-artefacts.ts` | When the request sets a `bucket`, store node outputs as `launchArtefacts` |
| `set_launch_errors` | `jobs/set-launch-errors.ts` | Copy `PIPELINE_ERRORS` to the Mongo launch, emit `set_errors` |
| `archive_launch` | `jobs/archive-launch.ts` | 10 s after a Launch's first recorded outcome (again while a Node still runs), copy its errors, pipeline outputs and every Node (status, state, progress, inputs, outputs, Child Launches, logs) from the live state to Mongo (`launches`, `launchNodes`; ADR 0025), and its pipeline as a shared snapshot (`pipelineSnapshots`, referred to by `launches.pipelineHash`; ADR 0027). Every per-launch route reads this archive once the live state is gone. |
| `keep_launch_files` | `jobs/keep-launch-files.ts` | After the archive of a failed Launch, or of a Child Launch its failure stopped, copy the files its records refer to into `FAILED_BUCKET_NAME` and point `launches`, `launchNodes` and `launchArtefacts` at the copies (ADR 0036). Not planned while the variable is unset. |
| `record_test_result` | `jobs/record-test-result.ts` | When a Launch of a Test Case ends (`calledVia: "test"`), judge the case's Checks on its outputs and close the Test Run after its last case (`testRuns`; ADR 0040). The periodic `sweep_test_runs` plans it again for a Launch whose job was lost. |
| `record_launch_interrupted` | `jobs/record-launch-interrupted.ts` | Record an interrupted launch's open node executions and launch run |
| `packages_updates` / `update_package` | `jobs/check-package-updates.ts`, `jobs/update-package.ts` | Node package update checks and installs |

## Deploys (pipelines as APIs)
`POST /api/projects/:id/deploy` snapshots the project's pipeline, launch request, environment and concurrency `scope` into a `Deploy`.
- Each deploy is a new, kept version in Mongo (`deploys`), numbered per address; the address (`deployAddresses`) belongs to one Project and points to its current version, which is mirrored in Redis under `deploy[:prefix]:slug` (ADR 0023). Making another version current rewrites that copy. Who may claim an address is ADR 0022. A Deploy carries no concurrency scope: its Project holds one and saves it on its own, and the first Project that saves a scope id claims it (`scopeClaims`, ADR 0033, ADR 0034).
- The public endpoint `POST /api/[:prefix/]:slug/launch` reads the deploy from Redis, merges the request body into the deployed launch request, and calls the same `launches.run()` with notifications off.
- Callers poll the launch state and data endpoints under `/api/launches/:id`.

## Other subsystems
- **DMS** (`api/dms`, `app/nocodb.ts`): databases backed by NocoDB.
- **Assets / artefacts**: user uploads and saved launch results in S3; images are served through imgproxy.

## Schemas
`backend/schemas/*.json` define the pipeline spec: pipeline, node, flow, node-package, project, launch-request and user.
- `cli schemas compile` (`make schemas`) dereferences them into `compiled.json` and copies it to `frontend/src/schemas/`.
- The backend validates imports with AJV (`app/ajv.ts`). The frontend uses the same schemas for the JSON/YAML editors.

## Frontend
Angular 22 module-based app (`frontend/src`):
- `app/` — feature components:
  - project list and projects;
  - the visual pipeline editor (`edit-pipeline-*`, `edit-node-*`, `edit-flow-transformer`);
  - playground, launches and node inspection (`node-logs`, `node-jobs`, `node-state`, `node-outputs`);
  - deploy and API playground (`deploy-pipeline`, `play-via-api`);
  - node packages, assets, artefacts, users.
- `services/` — `http.service.ts` (REST), `live.service.ts` (socket.io rooms for launch and user events; it connects with the user token while signed in and joins its rooms again after every reconnect), `me.service.ts`, `project.manager.ts` (editing state for the open project). `launch-feeds.ts` is the Launch feed: one per launch, provided by the canvas editor for its cards and drawers. It listens to the launch's node events (`launch-events.ts`, the socket adapter), loads and polls the watched nodes' status, inputs, outputs and progress, and works out the launch state (`utils/launch-state.ts`); the Node card, node drawers, logs and the editor read from it.
- `utils/launch-values.ts` holds the Launch Request values: the one rule for the value a Node input or Pipeline Input has (the stored value, else the default) and when a stored value is dropped (`null`, an emptied number, equal to the default, or `""` without a non-empty default). The canvas, the Node drawer, node apps, the Pipeline Input editor and the Playground read and write through it, and `project.manager.ts` runs its sanitize pass before diffing and PATCHing the project. `utils/pipeline-editor.ts` edits the Pipeline's structure (Nodes, Flows). The canvas component wires events and permissions to it and to three more: `utils/canvas-layout.ts` edits how the Pipeline lies on the canvas (places, sizes, colours, groups; one save when a drag ends), `utils/canvas-selection.ts` holds what is picked, and `utils/followed-launch.ts` follows the shown Launch from its start to how it ended.
- `utils/launch-starter.ts` is the Launch starter: it saves the Project (`ProjectManager.kick()`, through a save-status port) and then posts the Launch (an HTTP port), for the whole Pipeline from its Start Nodes or one Node inclusive. A failed save ends the Launch with `ProjectNotSavedError` and posts nothing. The canvas runs through it, the Playground launches its own request through it without a save. Its `RunClock` keeps the shown Launch's elapsed time (ticking while running, frozen once it stops) and reads the recorded run of a finished Launch. `utils/launch-outcome.ts` (`LaunchOutcome`) reads the shown Launch's status (`GET /api/launches/status`) when it opens, on each resync of its feed and every few seconds while nothing runs, until it ended: the top bar pill takes how the Launch ended from it, so it agrees with the launches list before the run is recorded and for a Launch that never ran a Node.
- `resolvers/` and `guards/` load route data and handle auth. `models/` mirrors backend models with class-transformer.
- Runtime config comes from `window.PRERENDER`, injected by the backend.
- The app is English-only and served at `/` (`ng build`, base href `/`, ADR 0028).

## Local infrastructure and deployment
- `tools/compose/compose.yaml` runs mongo, redis (redis-stack), kafka, clickhouse, the `piper-deno` sandbox image, imgproxy and nginx. The app processes run on the host, and nginx proxies to them via `host.docker.internal`:
  - frontend: 4200
  - server: 8081
  - sockets: 8082
  - oauth: 8083
  - nocodb: 8085
- `make up-sso` adds a local Authentik (profile `sso`, `http://localhost:9080`) for OIDC sign-in; see `docs/sso.md`.
- Production: `devops/docker/Dockerfile` builds a single image. GitHub Actions pushes it to GHCR on `main`, and it is deployed to Docker Swarm (separate `piper-swarm` repo), where each process runs as its own service and worker groups are scaled independently.
