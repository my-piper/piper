import clickhouse from "app/clickhouse";
import {
  DailyRuns,
  HourlyRuns,
  NodeRunsStats,
  ProjectRunsSummary,
  ProjectStats,
  RunsSummary,
  SlaBreach,
  SlaStats,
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
  judged: Numeric;
  breaches: Numeric;
};

type BreachRow = {
  launch: string;
  deploy: string;
  launchedAtMs: Numeric;
  durationMs: Numeric;
};

/** The stored fields of a Project its stats read. */
export type StatsProject = { _id: string; slaSeconds?: number | null };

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
  breaches: Numeric;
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

// A Launch the SLA judges: a Finished Launch of a Deploy. Playground Launches
// have no deploy, and a failed Launch is an error, not a breach (#1180).
const JUDGED = `(status = 'done' AND deploy != '')`;

// The SLA in milliseconds, 0 for a Project without one: of the one Project
// read, or of each row's Project.
const PROJECT_SLA = `{slaMs: UInt32}`;
const ROW_SLA = `transform(project, {projects: Array(String)}, {slasMs: Array(UInt32)}, 0)`;

// an SLA Breach: as long as the SLA is still within it
function breached(slaMs: string): string {
  return `(${JUDGED} AND ${slaMs} > 0 AND durationMs > ${slaMs})`;
}

function slaMsOf({ slaSeconds }: StatsProject): number {
  return (slaSeconds ?? 0) * 1000;
}

// launch_runs has a row per finished Launch, kept like node_executions for the
// Launch retention's days (#906): a longer period counts only those.
// Aliases differ from the column names: ClickHouse resolves an alias before a column
const summaryColumns = (slaMs: string) => `
  count() AS total,
  countIf(status = 'done') AS succeeded,
  countIf(status = 'error') AS failed,
  countIf(status = 'interrupted') AS interrupted,
  countIf(${RAN}) AS ran,
  sumIf(durationMs, ${RAN}) AS totalDurationMs,
  sum(queuedMs) AS totalQueuedMs,
  maxIf(durationMs, ${RAN}) AS longestMs,
  quantilesTDigestIf(0.5, 0.95)(durationMs, ${RAN}) AS quantiles,
  toUnixTimestamp64Milli(max(launchedAt)) AS lastRunAt,
  countIf(${JUDGED}) AS judged,
  countIf(${breached(slaMs)}) AS breaches`;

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

// how the Launches did against the Project's SLA; null without one
function toSla(
  { slaSeconds }: StatsProject,
  row?: Pick<SummaryRow, "judged" | "breaches">
): SlaStats | null {
  return slaSeconds
    ? new SlaStats({
        seconds: slaSeconds,
        launches: toNumber(row?.judged ?? 0) ?? 0,
        breaches: toNumber(row?.breaches ?? 0) ?? 0,
      })
    : null;
}

function toSummary(row: SummaryRow, project: StatsProject): RunsSummary {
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
    sla: toSla(project, row),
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

/**
 * The runs summary of each Project that ran in the period or has an SLA, which
 * shows without runs too.
 */
export async function getProjectsRunsSummary(
  projects: StatsProject[],
  period: StatsPeriod
): Promise<ProjectRunsSummary[]> {
  if (projects.length === 0) {
    return [];
  }

  const rows = await select<ProjectSummaryRow>(
    `SELECT project, ${summaryColumns(ROW_SLA)}
    FROM launch_runs
    WHERE project IN {projects: Array(String)} AND ${periodFilter(period)}
    GROUP BY project`,
    {
      projects: projects.map(({ _id }) => _id),
      slasMs: projects.map(slaMsOf),
      ...periodParams(period),
    }
  );
  const byProject = new Map(rows.map((row) => [row.project, row]));
  return projects
    .filter(({ _id, slaSeconds }) => byProject.has(_id) || slaSeconds)
    .map((project) => {
      const row = byProject.get(project._id);
      return new ProjectRunsSummary({
        project: project._id,
        ...(row ? toSummary(row, project) : { sla: toSla(project) }),
      });
    });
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
    sumIf(durationMs, ${RAN}) AS totalDurationMs,
    countIf(${breached(PROJECT_SLA)}) AS breaches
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
    slaBreaches: toNumber(row.breaches ?? 0) ?? 0,
  };
}

/** The Launches furthest over the Project's SLA; none without one. */
async function getSlaBreaches(
  project: StatsProject,
  period: StatsPeriod
): Promise<SlaBreach[]> {
  if (!project.slaSeconds) {
    return [];
  }

  const rows = await select<BreachRow>(
    `SELECT launch, deploy, durationMs,
      toUnixTimestamp64Milli(launchedAt) AS launchedAtMs
    FROM launch_runs
    WHERE project = {project: String} AND ${periodFilter(period)}
      AND ${breached(PROJECT_SLA)}
    ORDER BY durationMs DESC, launchedAt DESC
    LIMIT 10`,
    { project: project._id, slaMs: slaMsOf(project), ...periodParams(period) }
  );
  return rows.map(
    ({ launch, deploy, launchedAtMs, durationMs }) =>
      new SlaBreach({
        launch,
        deploy,
        launchedAt: new Date(toNumber(launchedAtMs)),
        durationMs: toNumber(durationMs),
      })
  );
}

export async function getProjectStats(
  project: StatsProject,
  period: StatsPeriod
): Promise<ProjectStats> {
  const params = {
    project: project._id,
    slaMs: slaMsOf(project),
    ...periodParams(period),
  };
  const [[summary], series, nodes, slaBreaches] = await Promise.all([
    select<SummaryRow>(
      `SELECT ${summaryColumns(PROJECT_SLA)}
      FROM launch_runs
      WHERE project = {project: String} AND ${periodFilter(period)}`,
      params
    ),
    select<SeriesRow>(seriesQuery(period), params),
    getNodeRunsStats(project._id, period),
    getSlaBreaches(project, period),
  ]);

  const runs = toNumber(summary?.total) ?? 0;
  const ran = toNumber(summary?.ran) ?? 0;
  const [p50] = summary?.quantiles ?? [];
  return new ProjectStats({
    period,
    ...(summary
      ? toSummary(summary, project)
      : new RunsSummary({ sla: toSla(project) })),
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
    slaBreaches,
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
