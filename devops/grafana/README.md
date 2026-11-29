# Grafana dashboards

Two dashboards on Piper's ClickHouse analytics:

| File | UID | Shows |
| --- | --- | --- |
| `dashboards/pipelines-overview.json` | `piper-pipelines` | Common statistics and the problem pipelines and nodes: slowest, most failing, most called, longest queue wait, recent errors. A pipeline name opens the details dashboard. |
| `dashboards/pipeline-details.json` | `piper-pipeline` | One pipeline: launches, durations, queue wait, a per-node table, node results, recent launches, errors and node messages. |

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

## Rules

- A pipeline is identified by its project id and labelled with its pipeline name and the end of the id. Pipeline names are not unique.
- A launch fails when it ends with `error`. `interrupted` launches are shown apart and left out of durations.
- A node execution fails with `error`, `timeout` or `memory`. A node execution includes its repeats and retries.
- The overview's **Scope** and **Launched by** filters apply to launch panels. Node panels follow only **Launched by**. Errors and the 12-month trend follow neither: their tables do not have these columns.

## Retention

How far back each panel can go is limited by its table's TTL (`migrations/clickhouse`):

| Table | Kept | Panels |
| --- | --- | --- |
| `launch_runs` | 7 days | launch stats, launches, durations, queue wait, top pipelines, recent launches |
| `pipeline_errors`, `pipeline_messages` | 7 days | errors, node messages |
| `node_executions` | 90 days | nodes, node results, top nodes |
| `launch_runs_daily` | 12 months | the 12-month panels (fixed to the last year) |

Pick a time range of 7 days or less for launch panels; longer ranges show only the last 7 days.

## Not covered

BullMQ queue metrics (`metrics.ts`) are not scraped into Prometheus yet, so the dashboards have no queue panels. Queue wait comes from `queuedMs` (launches) and `waitMs` (nodes).
