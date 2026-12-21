import clickhouse from "app/clickhouse";
import {
  DailyRuns,
  HourlyRuns,
  NodeRunsStats,
  ProjectRunsSummary,
  ProjectStats,
  RunsSummary,
  StatsPeriod,
} from "models/project-stats";
import { executionsFilter, hourly, periodFilter, periodParams } from "./period";

// ClickHouse quotes 64-bit integers in JSON, and NaN comes from empty quantiles
type Numeric = number | string | null;

type SummaryRow = {
  total: Numeric;
  ran: Numeric;
  succeeded: Numeric;
  failed: Numeric;
  interrupted: Numeric;
  totalDurationMs: Numeric;
  totalQueuedMs: Numeric;
  longestMs: Numeric;
  quantiles: Numeric[];
  lastRunAt: Numeric;
};

type ProjectSummaryRow = SummaryRow & { project: string };

// a day (yyyy-MM-dd) or an hour's first instant (Unix ms)
type SeriesRow = {
  bucket: Numeric;
  total: Numeric;
  ran: Numeric;
  succeeded: Numeric;
  failed: Numeric;
  interrupted: Numeric;
  totalDurationMs: Numeric;
};

type NodeRow = {
  node: string;
  total: Numeric;
  failed: Numeric;
  avgDurationMs: Numeric;
  p95DurationMs: Numeric;
  avgWaitMs: Numeric;
};

// A run whose duration counts: an interrupted one was cut short, and one that
// ended still queued never ran (its startedAt is its finishedAt, #998).
export const RAN = `(status != 'interrupted' AND startedAt < finishedAt)`;

// launch_runs has a row per finished Launch, kept like node_executions for the
// Launch retention's days (#906): a longer period counts only those.
// Aliases differ from the column names: ClickHouse resolves an alias before a column
const SUMMARY_COLUMNS = `
  count() AS total,
  countIf(status = 'done') AS succeeded,
  countIf(status = 'error') AS failed,
  countIf(status = 'interrupted') AS interrupted,
  countIf(${RAN}) AS ran,
  sumIf(durationMs, ${RAN}) AS totalDurationMs,
  sum(queuedMs) AS totalQueuedMs,
  maxIf(durationMs, ${RAN}) AS longestMs,
  quantilesTDigestIf(0.5, 0.95)(durationMs, ${RAN}) AS quantiles,
  toUnixTimestamp64Milli(max(launchedAt)) AS lastRunAt`;

// A Child Launch's rows carry the "<project>:<node>" hops from the top-level
// Launch down to the node that started it, the last hop being its caller.
// Nodes that started Child Launches are shown as calls, not as nodes: their
// own time is spent polling the child.
export function notCallingNodes(
  lastHopMatch: string,
  period: StatsPeriod
): string {
  return `node NOT IN (
    SELECT DISTINCT parentNode FROM launch_runs
    WHERE ${lastHopMatch} AND ${periodFilter(period)}
  )`;
}

// node_executions has a row per execution: the invocations (repeats, retries)
// of a node up to its outcome. Interrupted executions have no real duration.
function nodeExecutionsQuery(where: string, period: StatsPeriod): string {
  return `
  SELECT node,
    count() AS total,
    countIf(result IN ('error', 'timeout', 'memory')) AS failed,
    avgIf(durationMs, result != 'interrupted') AS avgDurationMs,
    quantileTDigestIf(0.95)(durationMs, result != 'interrupted') AS p95DurationMs,
    avgIf(waitMs, result != 'interrupted') AS avgWaitMs
  FROM node_executions
  WHERE ${where}
    AND ${executionsFilter(period)}
  GROUP BY node
  ORDER BY avgDurationMs DESC
  LIMIT 10`;
}

export function toNumber(value: Numeric): number | null {
  const number = Number(value);
  return value === null || !Number.isFinite(number) ? null : number;
}

function average(sum: Numeric, count: number): number | null {
  return count > 0 ? Math.round(toNumber(sum) / count) : null;
}

export function round(value: Numeric): number | null {
  const number = toNumber(value);
  return number === null ? null : Math.round(number);
}

function toSummary(row: SummaryRow): RunsSummary {
  const runs = toNumber(row.total) ?? 0;
  const ran = toNumber(row.ran) ?? 0;
  const succeeded = toNumber(row.succeeded) ?? 0;
  return new RunsSummary({
    runs,
    succeeded,
    failed: toNumber(row.failed) ?? 0,
    interrupted: toNumber(row.interrupted) ?? 0,
    successRate: runs > 0 ? succeeded / runs : null,
    avgDurationMs: average(row.totalDurationMs, ran),
    p95DurationMs: ran > 0 ? round(row.quantiles?.[1]) : null,
    lastRunAt: runs > 0 ? new Date(toNumber(row.lastRunAt)) : null,
  });
}

export async function select<T>(
  query: string,
  query_params: Record<string, unknown>
): Promise<T[]> {
  return await (
    await clickhouse.query({ query, format: "JSONEachRow", query_params })
  ).json<T>();
}

export async function getProjectsRunsSummary(
  projects: string[],
  period: StatsPeriod
): Promise<ProjectRunsSummary[]> {
  if (projects.length === 0) {
    return [];
  }

  const rows = await select<ProjectSummaryRow>(
    `SELECT project, ${SUMMARY_COLUMNS}
    FROM launch_runs
    WHERE project IN {projects: Array(String)} AND ${periodFilter(period)}
    GROUP BY project`,
    { projects, ...periodParams(period) }
  );
  return rows.map(
    (row) => new ProjectRunsSummary({ project: row.project, ...toSummary(row) })
  );
}

// the runs of each day, or of each hour for a period of hours
function seriesQuery(period: StatsPeriod): string {
  const bucket = hourly(period)
    ? "toUnixTimestamp(toStartOfHour(launchedAt)) * 1000"
    : "toString(toDate(launchedAt))";
  return `SELECT ${bucket} AS bucket,
    count() AS total,
    countIf(status = 'done') AS succeeded,
    countIf(status = 'error') AS failed,
    countIf(status = 'interrupted') AS interrupted,
    countIf(${RAN}) AS ran,
    sumIf(durationMs, ${RAN}) AS totalDurationMs
  FROM launch_runs
  WHERE project = {project: String} AND ${periodFilter(period)}
  GROUP BY bucket
  ORDER BY bucket`;
}

function toBucketRuns(row: SeriesRow) {
  return {
    succeeded: toNumber(row.succeeded) ?? 0,
    failed: toNumber(row.failed) ?? 0,
    interrupted: toNumber(row.interrupted) ?? 0,
    avgDurationMs: average(row.totalDurationMs, toNumber(row.ran) ?? 0),
  };
}

export async function getProjectStats(
  project: string,
  period: StatsPeriod
): Promise<ProjectStats> {
  const params = { project, ...periodParams(period) };
  const [[summary], series, nodes] = await Promise.all([
    select<SummaryRow>(
      `SELECT ${SUMMARY_COLUMNS}
      FROM launch_runs
      WHERE project = {project: String} AND ${periodFilter(period)}`,
      params
    ),
    select<SeriesRow>(seriesQuery(period), params),
    getNodeRunsStats(project, period),
  ]);

  const runs = toNumber(summary?.total) ?? 0;
  const ran = toNumber(summary?.ran) ?? 0;
  const [p50] = summary?.quantiles ?? [];
  return new ProjectStats({
    period,
    ...(summary ? toSummary(summary) : new RunsSummary()),
    p50DurationMs: ran > 0 ? round(p50) : null,
    maxDurationMs: ran > 0 ? toNumber(summary.longestMs) : null,
    avgQueuedMs: average(summary?.totalQueuedMs, runs),
    ...(hourly(period)
      ? {
          hourly: series.map(
            (row) =>
              new HourlyRuns({
                hour: new Date(toNumber(row.bucket)),
                ...toBucketRuns(row),
              })
          ),
        }
      : {
          daily: series.map(
            (row) =>
              new DailyRuns({ day: String(row.bucket), ...toBucketRuns(row) })
          ),
        }),
    nodes,
  });
}

export async function getNodeRunsStats(
  project: string,
  period: StatsPeriod
): Promise<NodeRunsStats[]> {
  return await nodeRunsStats(
    `project = {project: String}
    AND ${notCallingNodes("startsWith(arrayElement(callers, -1), {caller: String})", period)}`,
    period,
    { project, caller: `${project}:`, ...periodParams(period) }
  );
}

/** The slowest nodes of the node_executions rows matching `where`. */
export async function nodeRunsStats(
  where: string,
  period: StatsPeriod,
  params: Record<string, unknown>
): Promise<NodeRunsStats[]> {
  const rows = await select<NodeRow>(
    nodeExecutionsQuery(where, period),
    params
  );
  return rows.map(
    (row) =>
      new NodeRunsStats({
        node: row.node,
        runs: toNumber(row.total) ?? 0,
        failed: toNumber(row.failed) ?? 0,
        avgDurationMs: round(row.avgDurationMs) ?? 0,
        p95DurationMs: round(row.p95DurationMs) ?? 0,
        avgWaitMs: round(row.avgWaitMs) ?? 0,
      })
  );
}
