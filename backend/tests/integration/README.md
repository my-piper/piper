# Backend integration tests

Use the Node.js version in `.nvmrc` and a running Docker daemon with Docker Compose v2:

```sh
npm run test:integration
npm run test:integration -- pipeline.test.ts --reporter=verbose
npm run test:integration -- deno.test.ts
npm run test:integration -- e2e.test.ts
```

The command starts MongoDB, Redis, ClickHouse, and the project's pinned Deno image from
`compose.yaml`. Every invocation gets a random Compose project, Mongo database,
and loopback ports. MongoDB, Redis and ClickHouse data live in container tmpfs; no development
services, fixed ports, persistent volumes, or credentials are used. Images are
downloaded on the first run. Suites run serially and are excluded from `npm test`.

Before any suite, the runner applies `migrations/clickhouse` with the real
`migrate` tool (the `migrate` service, the version the image ships) into a
`migrations` database of their own: up, down to nothing, and up again. A
migration ClickHouse or `migrate` refuses fails the run, even a filtered one.

The runner waits for database health checks, supplies `PIPER_TEST_MONGO_URL`,
`PIPER_TEST_MONGO_DATABASE`, `PIPER_TEST_REDIS_PORT`, `PIPER_TEST_DENO_URL`, and
`PIPER_TEST_CLICKHOUSE_URL`,
then invokes the integration Vitest config. These settings are generated for the
run; do not point them at an existing stack. Setup validates them, discards
inherited application settings, and prevents `.env` loading. The application
Redis client uses database 1, while BullMQ's independent connection uses database 5. Host connections are restricted to the four allocated service ports and
to HTTP servers a suite itself listens on (`allowTestServer` in `network.ts`).

Pipeline tests exercise real MongoDB persistence, both Redis clients, Piper's
queue wrappers, production worker registrations, and node/launch logic. Only
Deno execution, analytics, notifications, error reporting, and object storage
boundaries have explicit factories. Deterministic Deno results keep retry and
scheduling cases independent of providers. Model transformations remain real.

The Deno smoke suite uses the real HTTP adapter and service image, checking both
isolation modes, serialized values, logs, and exception mapping. Scripts are local
and do not call external AI providers. Service readiness and job completion use
bounded polling; a finished launch is awaited through the live state
(`finished.ts`: every pipeline output it waits for has a value), not by
polling raw keys; delayed jobs are explicitly promoted after their delayed state
has been asserted.

The end-to-end suite runs the two-node fixture pipeline through real workers and
real Deno without any execution double: it checks that falsy inputs survive the
worker/Deno round trip into the pipeline output and node logs, and that a script
exception is recorded as the node's error status without publishing an output.

The Child Launch suite starts children from Deploys stored in Redis
(`publishDeploy`) through the real node workers, with deterministic Deno
results. A parent node's delay is long, so each test promotes the delayed node
itself once the child is in the state under test: finished, still running,
failed, or interrupted along a three-level chain. The end-to-end suite repeats
the finished case with real Deno scripts and a short delay, pinning the
`{ __type: "launch" }` result and `children` payload contract of ADR 0001.

Suite teardown closes all application queues/workers and observer queues, drops
the test database, clears both Redis databases, and closes all clients. A failure
case checks BullMQ deduplication and queue/event/worker cleanup. The outer runner
removes its containers, volumes, and network in `finally`, including startup/test
failures and SIGINT/SIGTERM. An uncatchable kill or daemon failure can prevent
cleanup; the printed `piper-tests-*` project name identifies that run for manual
`docker compose -f tests/integration/compose.yaml -p <project> down -v` cleanup.

The MCP suite serves `createMcpApp` on a loopback port and drives it with the
SDK's `Client` and `StreamableHTTPClientTransport`, authenticated by an API
token from `createApiToken`. Its Deploys are frozen with `freeze` and run
through real workers and real Deno: tool listing on `/mcp` and on a per-Deploy
URL, a finished call with progress, a failed launch, `list_launches`,
`get_launch_logs`, and a slow script followed with `get_launch` and stopped
with `interrupt_launch`. A second app with a 200 ms call timeout answers the
slow launch as running. A wrong token is refused with 401.

The node stats suite creates `node_executions` from its ClickHouse migration
(without the Kafka consumer) and runs the project stats query on it. The
pipeline suite checks, through real workers and Redis, that a node's repeats and
retried attempts make one execution record, and that its last failed attempt or
an interrupted launch closes it.

The pipeline suite also binds the protracted node queue to check the
processing lock (#616) for real: a node whose run outlasts the lock's 20 s is
kept locked by its heartbeat and runs once, while a concurrent job is
re-planned as one delayed retry that waits again in place and, once the run
finished, finds the node processed and is removed. That case waits 22 s on
purpose, the lock's own expiry, rather than shortening it.

The live-state store suite runs the Redis adapter of the Launch live state
(`packages/launches/live-state/redis-store.ts`) on the real Redis: a guarded
batch (`execIf`, #623) gives the same replies as the same batch unguarded and
writes nothing while a guard key holds another value, and a run's completion
lands only while it holds the node's processing lock, with stopped still
winning; a failure the queue reports after the run released the lock lands
only if no later run took the node since.

The oldest waiting job suite processes a disposable queue by hand on the real
Redis and BullMQ scripts (#1032): a job queued an hour ago, moved back to
delayed and promoted reads as waiting for seconds, not an hour. It pins what
`piper_queue_oldest_waiting_seconds` relies on: promotion resets the job's
`delay` and keeps its `timestamp`, while `processedOn` holds the start of the
attempt that delayed it.

The Launch cleanup suite stores Launches in the real Mongo and live state in
the real Redis: `clearLaunches` deletes those older than the cutoff that ended
or have neither an end status nor live state, with their artefacts, and keeps
an old Launch that is still live. It also checks that both of its queries use
the `status_launched` index (migration `000023`). Its setup deletes every
Launch older than the cutoff, so other suites must not rely on old Launches.

The lists' cursor indexes suite applies the migrations that index `cursor`
(`000037` for `projects`, `000038` for `users`, `assets` and
`launchArtefacts`) and explains each paged list as its service filters it
(ADR 0028): a page is read from the index without a sort in memory, and a
deep page examines only the documents it answers. It does the same for the
Drafts, which page by a date and `_id` on the index of `000039`, and checks
that `000040` drops the Batches that `000039` also indexed and brings their
indexes back on the way down. The drafts paging suite reads the Drafts
through their real store, paging through Drafts dated alike.

The pipeline messages paging suite creates `pipeline_messages` from its
ClickHouse migration and pages a Launch's messages by the opaque cursor of
`listMessages` (#966): more messages share one second than a page holds, and
identical messages share one, and every message is read once, in order.

The queue connection suite puts a TCP proxy in front of Redis and lets the open
connections go silent without closing them (#1071): an idle worker keeps its
connections, and once they are silent the BullMQ client replaces them and the
next job runs. It shortens the 30 s socket timeout to 7 s, still longer than an
idle worker's 5 s blocking read.

The same command runs in CI before image publication. Kafka, object storage, and
socket delivery remain outside this suite's scope.

The route order suite imports the whole API graph (`api/routes.ts`, what
`server.ts` mounts) and checks that no static GET route comes after a
parameter route that also matches it: Express answers with the first match, so
`/api/projects/:_id` before `/api/projects/stats` turns every stats request
into a 404 (#653). It runs here because the graph imports the real Redis
clients; it swaps the suite's stand-ins for the real `app/s3` and `app/io`,
which it never calls, and reads Express 4's private `_router.stack`.
