# Grafana dashboards

Two dashboards on Piper's ClickHouse analytics and one on the live runtime from Prometheus:

| File                                 | UID               | Shows                                                                                                                                                                                                                        |
| ------------------------------------ | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dashboards/pipelines-overview.json` | `piper-pipelines` | Common statistics and the problem pipelines and nodes: slowest, most failing, most called, longest queue wait, recent errors. A pipeline name opens the details dashboard.                                                   |
| `dashboards/pipeline-details.json`   | `piper-pipeline`  | One pipeline: launches, durations, queue wait, a per-node table, node results, recent launches, errors and node messages.                                                                                                    |
| `dashboards/runtime.json`            | `piper-runtime`   | The live runtime: running Launches and nodes, queue saturation and wait, scopes, Deno latency and errors, running pipelines, the processes, MCP tool calls and the Package Registry. A pipeline opens the details dashboard. |

The links between them use the UIDs, so keep the UIDs when importing.

## Setup

1. Install the official ClickHouse plugin (`grafana-clickhouse-datasource`) if Grafana does not have it.
2. Create a ClickHouse user that can only read Piper's database:

   ```sql
   CREATE USER grafana IDENTIFIED BY '<password>' SETTINGS readonly = 1;
   GRANT SELECT ON piper.* TO grafana;
   ```

3. Add a ClickHouse data source in Grafana. It points at the server in `CLICKHOUSE_URL` with that user. Set **Default database** to Piper's database (`CLICKHOUSE_DB`): the queries name tables without a database.
4. Import both JSON files (**Dashboards → New → Import**) into one folder. Then pick the data source in the **ClickHouse** variable at the top of each dashboard.

The runtime dashboard needs Prometheus (or VictoriaMetrics):

1. Scrape the `metrics` service as job `piper` (one replica: queue, Launch and scope gauges, BullMQ's `bullmq_job_count`) and every worker replica as job `piper-worker` (`GET /metrics` on the `-h` health port: node, Deno and Launch histograms and counters). In Docker Swarm both come from the `prometheus-job` / `prometheus-port` service labels of `piper-swarm` (workers: my-piper/piper-swarm#23). Scrape the MCP server as job `mcp` (`piper_mcp_*`) and the Package Registry as job `registry` (`registry_*`) for the **MCP** and **Registry** rows; the **Processes** row shows all four jobs.
2. Add a Prometheus data source in Grafana for that server.
3. Import `dashboards/runtime.json` into the same folder and pick the data source in its **Prometheus** variable. **Env** and **Stack** are the external `env` and `project` labels vmagent adds; without them they stay empty and match everything.

## Rules

- A pipeline is identified by its project id and labelled with its pipeline name and the end of the id. Pipeline names are not unique.
- A launch fails when it ends with `error`. `interrupted` launches are shown apart and left out of durations.
- A node execution fails with `error`, `timeout` or `memory`. A node execution includes its repeats and retries.
- The overview's **Scope** and **Launched by** filters apply to launch panels. Node panels follow only **Launched by**. Errors and the 12-month trend follow neither: their tables do not have these columns.

## Retention

How far back each panel can go is limited by its table's TTL (`migrations/clickhouse`):

| Table                                  | Kept      | Panels                                                                        |
| -------------------------------------- | --------- | ----------------------------------------------------------------------------- |
| `launch_runs`                          | 90 days   | launch stats, launches, durations, queue wait, top pipelines, recent launches |
| `pipeline_errors`, `pipeline_messages` | 7 days    | errors, node messages                                                         |
| `node_executions`                      | 90 days   | nodes, node results, top nodes                                                |
| `launch_runs_daily`                    | 12 months | the 12-month panels (fixed to the last year)                                  |

Launch panels go back 90 days; errors and node messages only 7.

## Runtime caveats

- Workers are summed over all replicas. All worker services are scraped as one job, so a replica can't be told by its queue: **Active jobs vs concurrency per replica** shows the per-replica concurrency, not the queue's total.
- **Stalled launches** (`piper_launches_stalled`, `piper_launches_zombie` before #579) counts started Launches that have not ended and gave no sign of activity for `LAUNCH_STALLED_GRACE_S` (300 s by default) past their active-until. A heartbeat, a planned Node job, a repeat or a retry keeps a Launch active until 30 s after it (after the job is due), so a Node job that waits in a busy queue for longer than the grace is counted too. It means lost work when it stays high while the queues are empty: a Launch that skipped a branch ends as `done` within moments of its last Node and never shows here (ADR 0035). `piper_launches_running` counts the rest, and the launch lists show the same Running/Stalled status.
- **Scope rejoins** (`piper_launch_scope_rejoined_total{scope}`, worker metric) counts waiting Launches that found themselves dropped from their concurrency scope's list and joined it again at its end. It should stay at zero: a Launch joins its scope with a heartbeat, so only a `run_launch` queue more than 30 s behind lets the list drop a waiting one (#978). A rollout that replaces code without the rejoin path can raise it once, in its first minutes: Launches the old code had dropped wait outside the list, and the new code lets them back in at its end. The rollout of 2026-12-21 10:04 UTC counted ~518 in `image_to_video_v6` that way, all between 10:05 and 10:08; they had waited outside the list for up to 3.9 h (#1033). A rejoin later in a rollout, or outside one, is a bug.
- **Scope drops** (`piper_launch_scope_dropped_total{reason}`, worker metric) counts Launches a concurrency scope's list dropped (ADR 0029). A started Launch keeps its place until it ends. `lapsed` counts Launches that lost their heartbeat before they started: rising, waiting Launches die before their turn or the `run_launch` queue runs more than 30 s behind (those rejoin, see Scope rejoins). `ended` counts Launches that were over (interrupted, run recorded, state expired) without leaving: rising, an ending path missed its `leaveScope`.
- **Scope limit** (`piper_scope_max_concurrent{scope}`, metrics app) is the limit in force in a scope: the `maxConcurrent` its Project saved, which every Launch in it follows (ADR 0032, ADR 0034). An unlimited scope has none, and neither has one a Project left, until its last Launch leaves. A Draft test does not set it.
- **Stalled at start** (`piper_scope_stalled{scope}`, metrics app) counts scoped Launches with no Node started more than 30 s after their launch (`STALLED_AT_START_AFTER`): started ones with no job left in any node queue (waiting, delayed or active), and waiting ones while their scope has a free slot (live started Launches below `maxConcurrent`, or no limit) whose `run_launch` job never let them in. A Launch waiting in a full scope only queues and is not counted. Neither is a started one whose first job only waits in a busy node queue: the queue panels show that (#1053). It should stay at zero; a `run_launch` queue more than 30 s behind raises it too, which the queue panels tell apart (#992). While a node queue holds more than 10,000 jobs (`QUEUED_JOBS_LIMIT`), a missing job can't be told and only waiting Launches count. It covers the start only: a started Launch whose Nodes stall later shows in **Stalled launches**, after `LAUNCH_STALLED_GRACE_S`. Launches that were already waiting when the metrics app's index came in (#992) are not counted; Launches without a scope count in **Stalled at start, no scope**.
- **Stalled at start, unlisted** (`piper_scope_unlisted`, metrics app, a series of the Stalled at start per scope panel) counts scoped Launches with no Node started more than 30 s after their launch that are in no scope's list: their scope dropped them as lapsed and they did not join it again. Neither `piper_scope_stalled` nor `piper_scope_waiting` sees such a Launch, which was #978's shape (#1064). A dropped Launch counts until its next `run_launch` pass joins it again, within about 60 s (the slow re-check, ADR 0031), so a short blip follows a lapsed drop. It should stay at zero. It has no `scope` label, because the index of unstarted Launches doesn't keep their scope; find it from the Launch.
- **Stalled at start, no scope** (`piper_unscoped_stalled`, metrics app, a series of the Stalled launches panel) counts Launches without a concurrency scope with no Node started more than 30 s after their launch and no job left in any node queue. Such a Launch is kicked at its launch, so its first job was lost or ended without starting a Node (#1018); one whose job only waits in a busy queue is not counted, with the same 10,000-job limit as **Stalled at start** (#1053). It should stay at zero, and catches a lost first job about `LAUNCH_STALLED_GRACE_S` sooner than **Stalled launches**. Launches launched before the metrics app's index came in (#1018) are not counted.
- **Launches done with outputs missing** (`piper_launches_outputs_missing_total{project_id}`, worker metric) counts Launches that ended as `done` with nothing left to run and a Required Output unset (ADR 0035). It has no alert: a Pipeline that runs only some of its branches does this by design. A Project that starts to show, or rises, may have a branch that stopped running after a change.
- **Dropped stream messages** (`piper_stream_dropped_total{topic}`, worker metric, on no panel yet) counts messages Kafka did not take. While it rises, the ClickHouse panels miss launches, node executions and errors, although the Launches themselves ran (#1072).
- When an external `project` label exists, Prometheus renames the Project id label of `piper_launches_running_by_pipeline` to `exported_project`; the pipelines table reads either.

## Alerts

The Prometheus alert rules live in `devops/prometheus/rules/`, are checked and tested by `promtool` in CI (`devops/prometheus/tests/`) and are loaded by `piper-swarm` (#1017):

- `launches.yml`: Launches stuck at their start (`piper_scope_stalled`, `piper_unscoped_stalled` and `piper_scope_unlisted` for 2 minutes, and lapsed scope drops).
- `queues.yml`, group `piper-queues`: stuck jobs, a waiting backlog over 500, a growing failed set, a paused queue, node queue wait p95 per execution type (rapid 1 s, regular 10 s, deferred 60 s, protracted 30 s), a node queue starting more than 80% of what its rate limiter allows for 15 minutes (`piper_queue_limiter_max`, `piper_queue_limiter_duration_seconds`), the oldest waiting job per queue for 10 minutes (rapid 60 s, regular 120 s, deferred 600 s, protracted 1200 s, `run_launch` 120 s), the metrics app down, and worker targets under 90% of their 6-hour median.
- `queues.yml`, group `piper-runtime`: the share of node timeouts and out-of-memory, the share of failed Deno requests (both over 3% with at least 50 in 15 minutes), scope rejoins and stalled Launches.

The thresholds sit above the 7-day production baselines. The queue rules read `bullmq_job_count` and must survive its quirks:

- `completed` and `failed` are the retained sets (`removeOnComplete`, `removeOnFail`), not counters. `rate()` and `increase()` read each trim as a reset, so the rules compare the set with 15 minutes ago. A failed set already at its cap cannot grow and stays silent.
- `instance` is summed away: Swarm task IPs change on every redeploy, and old ones linger with `up` 0.
- `piper_queue_oldest_waiting_seconds` counts from when a job last entered the wait list. BullMQ records no time for a job moved back to delayed (`moveToDelayed`: a Launch held in its scope, a retry, a repeat, a sandbox wait) and resets its `delay` when promoting it, so the gauge counts such a job from the start of the attempt that delayed it and reads high by that attempt and its delay (#1032). Before #1032 it counted from the first enqueue, so a Launch held in its scope read as hours old.

Mongo's alerts (connections, disk, restarts, …) are not among them: they cover every Mongo instance, not only Piper's, and live in Grafana, folder **Infrastructure** (group **MongoDB**), routed by `type="infrastructure"` to the Infrastructure Telegram.

Until `piper-swarm` loads these files, Grafana runs the same rules as Grafana-managed alerts in the folders **BullMQ** (group Piper) and **Piper** (group Runtime). They route by `env="production"` and `type="fullstack"` to the Fullstack Telegram. Remove them once #1017 is done.

## Not covered

The ClickHouse dashboards still take queue wait from `queuedMs` (launches) and `waitMs` (nodes).
