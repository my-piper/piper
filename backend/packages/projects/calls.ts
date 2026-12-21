import { DataError, NotFoundError } from "types/errors";
import uniq from "lodash/uniq";
import { CallStats, ProjectCalls, StatsPeriod } from "models/project-stats";
import { User } from "models/user";
import { allowedProjects, loadProject } from "packages/access";
import {
  notCallingNodes,
  nodeRunsStats,
  RAN,
  round,
  select,
  toNumber,
} from "./stats";
import { periodFilter, periodParams } from "./period";

// ClickHouse quotes 64-bit integers in JSON, and NaN comes from empty quantiles
type Numeric = number | string | null;

type CallRow = {
  hop: string;
  callingNode: string;
  calledDeploy: string;
  calledPipeline: string;
  projects: string[];
  total: Numeric;
  succeeded: Numeric;
  failed: Numeric;
  interrupted: Numeric;
  avgDurationMs: Numeric;
  p95DurationMs: Numeric;
  avgQueuedMs: Numeric;
};

// A Child Launch's rows carry `callers`: the "<project>:<node>" hops from the
// top-level Launch down to the node that started it. A path is such a list of
// hops, starting at a node of the viewed Project.

// rows of the Launches called at the path: their callers end with it
const AT_PATH = `length(callers) >= {depth: UInt32}
  AND arraySlice(callers, length(callers) - {depth: UInt32} + 1) = {path: Array(String)}`;

// rows of the Launches that the pipelines called at the path called in turn,
// from the Projects the viewer may open
const CALLED_BELOW = `length(callers) > {depth: UInt32}
  AND arraySlice(callers, length(callers) - {depth: UInt32}, {depth: UInt32}) = {path: Array(String)}
  AND splitByChar(':', arrayElement(callers, -1))[1] IN {projects: Array(String)}`;

// rows of the Launches the viewed Project's own nodes called
const CALLED_BY_PROJECT = `startsWith(arrayElement(callers, -1), {caller: String})`;

function callsQuery(where: string, period: StatsPeriod): string {
  return `
  SELECT arrayElement(callers, -1) AS hop,
    any(parentNode) AS callingNode,
    argMax(deploy, launchedAt) AS calledDeploy,
    argMax(pipeline, launchedAt) AS calledPipeline,
    groupUniqArray(project) AS projects,
    count() AS total,
    countIf(status = 'done') AS succeeded,
    countIf(status = 'error') AS failed,
    countIf(status = 'interrupted') AS interrupted,
    avgIf(durationMs, ${RAN}) AS avgDurationMs,
    quantileTDigestIf(0.95)(durationMs, ${RAN}) AS p95DurationMs,
    avg(queuedMs) AS avgQueuedMs
  FROM launch_runs
  WHERE ${where} AND ${periodFilter(period)}
  GROUP BY hop
  ORDER BY total DESC
  LIMIT 50`;
}

function hopProject(hop: string): string {
  return hop.slice(0, hop.indexOf(":"));
}

async function calls(
  user: User,
  where: string,
  period: StatsPeriod,
  params: Record<string, unknown>
): Promise<CallStats[]> {
  const rows = await select<CallRow>(callsQuery(where, period), params);
  const allowed = await allowedProjects(
    user,
    uniq(rows.flatMap(({ projects }) => projects)),
    "view"
  );
  return rows.map(
    (row) =>
      new CallStats({
        hop: row.hop,
        node: row.callingNode,
        deploy: row.calledDeploy,
        pipeline: row.calledPipeline,
        calls: toNumber(row.total) ?? 0,
        succeeded: toNumber(row.succeeded) ?? 0,
        failed: toNumber(row.failed) ?? 0,
        interrupted: toNumber(row.interrupted) ?? 0,
        avgDurationMs: round(row.avgDurationMs),
        p95DurationMs: round(row.p95DurationMs),
        avgQueuedMs: round(row.avgQueuedMs),
        locked: !row.projects.some((project) => allowed.has(project)),
      })
  );
}

/**
 * One level of a Project's nested calls over a period. Without a path: the
 * calls its own nodes made. With a path (hops from one of its nodes down):
 * the slowest nodes of the pipelines called there and the calls they made.
 * Only Projects the user may view are opened; a path through any other one
 * looks missing.
 */
export async function getProjectCalls(
  currentUser: User,
  _id: string,
  path: string[],
  period: StatsPeriod
): Promise<ProjectCalls> {
  const project = await loadProject(currentUser, _id, "view", { _id: 1 });

  if (path.length === 0) {
    return new ProjectCalls({
      period,
      calls: await calls(currentUser, CALLED_BY_PROJECT, period, {
        caller: `${project._id}:`,
        ...periodParams(period),
      }),
    });
  }

  if (hopProject(path[0]) !== project._id) {
    throw new DataError("The path must start at a node of the Project");
  }
  const through = uniq(path.slice(1).map(hopProject));
  const allowedThrough = await allowedProjects(currentUser, through, "view");
  if (through.some((id) => !allowedThrough.has(id))) {
    throw new NotFoundError();
  }

  const params = { path, depth: path.length, ...periodParams(period) };
  const called = await select<{ project: string }>(
    `SELECT DISTINCT project FROM launch_runs WHERE ${AT_PATH} AND ${periodFilter(period)}`,
    params
  );
  if (called.length === 0) {
    return new ProjectCalls({ period });
  }
  const projects = [
    ...(await allowedProjects(
      currentUser,
      called.map(({ project }) => project),
      "view"
    )),
  ];
  if (projects.length === 0) {
    throw new NotFoundError();
  }

  const scoped = { ...params, projects };
  const [nodes, below] = await Promise.all([
    nodeRunsStats(
      `project IN {projects: Array(String)} AND ${AT_PATH}
      AND ${notCallingNodes(CALLED_BELOW, period)}`,
      period,
      scoped
    ),
    calls(currentUser, CALLED_BELOW, period, scoped),
  ]);
  return new ProjectCalls({ period, nodes, calls: below });
}
