# Health checks

Every long-running backend component answers two probes for Kubernetes and
Docker Swarm (#523). `cli` and the migration jobs are one-shot: their exit code
is their health.

- **`/livez`**: the process works. It never checks a dependency, so a Mongo or
  Redis outage does not restart every replica. Two components add an
  in-process check: workers fail it when a BullMQ worker of a queue they
  process has stopped, and `periodic` fails it when a task has not finished a
  run for 3 of its intervals. `/health` is the old alias of `/livez`.
- **`/readyz`**: the component can serve. It runs the liveness checks, the
  dependencies the component cannot work without, and answers 503 from the
  moment the process receives SIGTERM, while `/livez` stays 200 until it exits.

Both answer `200` or `503` with `Cache-Control: no-store` and a body that names
each check, never why it failed (the reason is logged at `warn`):

```json
{
  "status": "fail",
  "checks": { "shutdown": "ok", "mongo": "ok", "redis": "fail" }
}
```

All checks of a probe run in parallel, each with a 1 s timeout, so a probe
answers within about a second. Results are not cached.

## Components

| Component (`make` target)                                 | Port (env, default)       | `/readyz` checks beyond liveness                |
| --------------------------------------------------------- | ------------------------- | ----------------------------------------------- |
| `server`                                                  | `SERVER_PORT`, 80         | mongo, redis                                    |
| `oauth`                                                   | `OAUTH_PORT`, 80          | mongo, redis                                    |
| `sockets`                                                 | `SOCKETS_PORT`, 80        | mongo, io_redis (the socket.io adapter's Redis) |
| workers (`process_*_nodes`, `run_launches`, …), with `-h` | `WORKER_PORT`, 80         | mongo, redis; liveness: queues                  |
| `periodic`                                                | `PERIODIC_PORT`, 80       | mongo, redis; liveness: ticks                   |
| `metrics`                                                 | `METRICS_PORT`, 80        | redis                                           |
| `registry`                                                | `REGISTRY_PORT`, 8085     | s3 (the registry bucket)                        |
| `mcp`                                                     | `MCP_PORT`, 8087          | mongo, redis                                    |
| `chrome`                                                  | `CHROME_SERVICE_POST`, 80 | browser (Puppeteer connected)                   |

Kafka, ClickHouse and Deno are never readiness checks: they are optional or fed
asynchronously, and gating on them would take every component down with them.

The probes are served on the component's own port, at the root, and are meant
for the orchestrator only: refuse them at the edge. The local nginx routes only
`/api`, `/oauth`, `/socket.io/` and `/mcp` (`= /mcp` and `/mcp/` only) to
backend components, so they are not reachable there. In Swarm, Traefik routes the whole domain to `server` and
strips `/oauth` for `oauth`, so `/livez`, `/readyz`, `/oauth/livez` and
`/oauth/readyz` would be public: `piper-swarm` answers them 403 with a
higher-priority router (my-piper/piper-swarm#24). The orchestrator calls each
task directly and is not affected. `server` and `oauth` also keep `app/server`'s
static `/health` and `/api/health`.

The image has no `HEALTHCHECK`: one image runs every component, each on its own
port. Declare the check per service. The image has `curl`.

## Docker Swarm

Swarm has one healthcheck and restarts a task that fails it, so it uses
`/livez`. A readiness failure must not restart containers.

```yaml
backend:
  command: ["server"]
  healthcheck:
    test: ["CMD", "curl", "-fsS", "http://localhost/livez"]
    interval: 30s
    timeout: 5s
    retries: 3
    start_period: 30s
  stop_grace_period: 40s
```

A load balancer in front of a component checks `/readyz`, so a replica that
lost a dependency or got SIGTERM leaves the rotation (in `piper-swarm`:
`traefik.http.services.backend.loadbalancer.healthcheck.path=/readyz`). Use the
component's port in the URL when it is not 80. Workers take up to 120 s
to finish their jobs on SIGTERM: give them `stop_grace_period: 130s`.

`mcp` listens on 8087 unless `MCP_PORT` says otherwise; route only `/mcp`
and `/mcp/…` to it, never its probes or `/metrics`:

```yaml
mcp:
  command: ["mcp"]
  environment:
    MCP_PORT: "8087"
  healthcheck:
    test: ["CMD", "curl", "-fsS", "http://localhost:8087/livez"]
    interval: 30s
    timeout: 5s
    retries: 3
    start_period: 30s
  stop_grace_period: 40s
```

## Kubernetes

Liveness on `/livez`; readiness and startup on `/readyz`:

```yaml
containers:
  - name: backend
    args: ["server"]
    ports:
      - name: http
        containerPort: 80
    startupProbe:
      httpGet: { path: /readyz, port: http }
      periodSeconds: 5
      failureThreshold: 24
    readinessProbe:
      httpGet: { path: /readyz, port: http }
      periodSeconds: 10
      timeoutSeconds: 3
      failureThreshold: 2
    livenessProbe:
      httpGet: { path: /livez, port: http }
      periodSeconds: 20
      timeoutSeconds: 3
      failureThreshold: 3
    lifecycle:
      preStop:
        exec: { command: ["sleep", "5"] }
terminationGracePeriodSeconds: 40
```

A component stops accepting connections as soon as it gets SIGTERM, and the
endpoint removal races with it: the `preStop` sleep lets the Service drop the
pod first. Workers serve no traffic; their readiness only reports. Give them
`terminationGracePeriodSeconds: 130`.

## Shutdown

On SIGINT or SIGTERM a component answers not ready, stops what it runs and
exits, cut short with exit code 1 after 30 s (workers: 120 s):

- `server`, `oauth`, `metrics`, `registry`: close the HTTP server and wait for
  in-flight requests.
- `mcp`: close the HTTP server and its idle connections; tool calls still
  waiting for their launch get the 30 s to answer, and their launches go on.
- `sockets`: close socket.io, its clients and the HTTP server.
- `chrome`: close the HTTP server, then the browser.
- `periodic`: stop scheduling, wait for running tasks, close the HTTP server.
- workers: close their queues (in-flight jobs finish) and the probe server.

Then every component closes the clients it opened, registered with
`closeOnShutdown`: the Redis clients (`app/redis`, the socket.io adapter's,
BullMQ's), the Mongo client (`app/mongo`) and the Kafka producer
(`app/stream`), which first gets up to 5 s to send its pending messages. A Redis client that is
disconnected at that moment is dropped instead of waiting for a reply; the
Mongo client doesn't wait for a server it can't reach either.

## Redis outages

The Redis clients connect when the component starts and reconnect on their own
afterwards. Losing Redis never ends the process: the client logs the first
error and reports it to Sentry once per outage, commands wait in the client's
offline queue, `/readyz` fails `redis` (or `io_redis`) so the orchestrator stops
routing to the replica, and `/livez` stays 200. When Redis is back the queued
commands run and `/readyz` recovers.

The shared clients begin connecting when their module loads, without awaiting
it (a top-level await would reorder the modules imported beside them and the
routes they register, #653), so importing them never waits for Redis. An
entrypoint can still wait before it listens: `server` and `oauth` await their
settings subscription (`watchSettingsChanges`), so if they start while Redis
is down their probes don't answer and the orchestrator restarts the task after
its liveness failures, as it does for any task that never comes up. Once
listening, a component whose first connect has not succeeded yet fails
`/readyz` on `redis` (or `io_redis`). A first connect that fails for good, such
as a wrong password, is logged and reported to Sentry.

Mongo is different: when the driver's first connect fails it closes the client
for good, and a process that kept running would fail every Mongo call while
`/livez` still answers (#1028). So the entrypoints that use Mongo (`server`,
`worker`, `periodic`, `sockets`, `oauth`, `mcp`) await `requireMongo` before
they start anything else: once it succeeds they go on, and if it fails, after
the driver's server selection timeout (30 s, inside the 60 s start period of
the healthcheck), it reports the error to Sentry and exits with code 1, so the
orchestrator starts a new task. Until it settles their probes don't answer.
The CLI doesn't call it: the driver connects on the first Mongo operation, so
commands without one, like `schemas compile`, need no Mongo.

## Kafka outages

Only the workers write to Kafka, and they run without it. The process's one
producer connects in the background and keeps trying, sends never hold up a
Node or a Launch, and a message Kafka doesn't take after the client's retries
is dropped: Launches go on, the analytics of that time are lost. An outage is
logged and reported to Sentry once, and `piper_stream_dropped_total{topic}` on
the workers' `/metrics` counts the dropped messages. Messages still pending 5 s
into the shutdown are lost and not counted.

## Code

The checks are in `backend/packages/health`: `runChecks`, `liveness` and
`readiness`, the shutdown flag, the in-process checks, and one module per
infrastructure check (`mongo`, `redis`, `s3`). Importing one of these loads
its client (Redis starts connecting at once, Mongo on `requireMongo` or its
first operation), so import only the ones the component uses. `mountHealth` in
`backend/api/health` serves the probes on an express app; mount it before any
catch-all route. `onShutdown` in `backend/utils/shutdown.ts` runs the shutdown and `closeOnShutdown` registers a client to close; `watchConnection` in `backend/app/redis/connection.ts` handles a Redis client's connection errors.
Each entrypoint picks its own checks.
