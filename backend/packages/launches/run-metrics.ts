import { notify } from "app/io";
import mongo from "app/mongo";
import { streams } from "app/streams";
import { USER_ROOM } from "consts/rooms";
import { MemoryLimitError, TimeoutError } from "types/errors";
import { LaunchEndedEvent } from "models/events";
import { InterruptCause } from "models/interrupt-cause";
import { deployPath, Launch } from "models/launch";
import { LaunchRunStatus } from "models/launch-run";
import { NodeExecutionResult } from "models/node-execution-record";
import { NodeRunResult } from "models/node-run";
import { PipelineEventType } from "types/pipeline";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { createLogger } from "utils/logger";
import { planArchive } from "./archive-launch";
import { planTestResult } from "./test-result";
import { liveState } from "./live-state";

const logger = createLogger("run-metrics");

type NodeRunContext = {
  launch: Launch;
  node: string;
  attempt: number;
  startedAt: Date;
  // when the job was due to run: planned time plus delay, or the repeat time
  dueAt: number;
};

// where a Launch was called from, the same on its launch run and node executions
function origin({ deploy, parent, parentNode, callers }: Launch) {
  return {
    deploy: deploy ? deployPath(deploy) : "",
    parent: parent ?? "",
    parentNode: parentNode ?? "",
    callers: callers ?? [],
  };
}

const toMs = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

export function getErrorResult(
  error: Error
): Exclude<NodeRunResult, "done" | "repeat"> {
  if (error instanceof TimeoutError) {
    return "timeout";
  }
  if (error instanceof MemoryLimitError) {
    return "memory";
  }
  return "error";
}

export async function recordNodeRun(
  { launch, node, attempt, startedAt, dueAt }: NodeRunContext,
  result: NodeRunResult,
  finishedAt: number = Date.now()
) {
  const { project, pipeline, launchedBy } = launch;
  const waitMs = toMs(startedAt.getTime() - dueAt);
  const durationMs = toMs(finishedAt - startedAt.getTime());
  const execution = pipeline.nodes.get(node)?.execution;
  workerMetrics.observeNodeRun(execution, waitMs / 1000, durationMs / 1000);
  streams.pipeline.runs.nodes.send({
    startedAt,
    launch: launch._id,
    project: project?._id,
    pipeline: pipeline.name,
    node,
    launchedBy: launchedBy?._id,
    execution,
    attempt,
    result,
    waitMs,
    durationMs,
  });

  await liveState.addInvocation(launch._id, node, {
    startedAt,
    finishedAt,
    waitMs,
    durationMs,
    attempt,
  });

  // an error ends the execution only on its last attempt, which
  // process-node-error decides
  if (result === "done") {
    await recordNodeExecution(launch, node, "done");
  }
}

// Sends the node's open execution, if any, with this outcome and closes it.
// Without finishedAt the execution ends with its last invocation.
export async function recordNodeExecution(
  launch: Launch,
  node: string,
  result: NodeExecutionResult,
  finishedAt?: Date
) {
  const open = await liveState.closeExecution(launch._id, node);
  if (!open) {
    return;
  }

  const { startedAt } = open;
  const finished = finishedAt?.getTime() ?? open.finishedAt;
  const { project, pipeline, launchedBy } = launch;
  const definition = pipeline.nodes.get(node);
  workerMetrics.observeNodeExecution(definition ?? {}, result);
  if (!countsInStats(launch)) {
    return;
  }
  streams.pipeline.runs.executions.send({
    startedAt: new Date(startedAt),
    finishedAt: new Date(finished),
    launch: launch._id,
    project: project?._id,
    pipeline: pipeline.name,
    node,
    launchedBy: launchedBy?._id,
    ...origin(launch),
    execution: definition?.execution,
    result,
    waitMs: toMs(open.waitMs),
    durationMs: toMs(finished - startedAt),
    activeMs: toMs(open.activeMs),
    invocations: toMs(open.invocations),
    attempts: toMs(open.attempts),
  });
}

/**
 * Whether a Launch gets its rows in launch_runs and node_executions, which
 * the stats of a Project count: the Launch of a Test Case doesn't, so tests
 * don't change what the stats say about real calls (ADR 0040). Its Test Run
 * keeps how it ended.
 */
function countsInStats({ calledVia }: Pick<Launch, "calledVia">) {
  return calledVia !== "test";
}

// Sends one row per launch: the first outcome wins, later ones are ignored.
// The first one is also kept on the stored Launch, for lists filtered by
// status, and tells the launching user's room that the launch ended, whether
// or not the launch notifies, so lists show its status at once. The first one
// also plans archiving the Launch into Mongo (ADR 0025).
export async function recordLaunchRun(
  launch: Launch,
  status: LaunchRunStatus,
  finishedAt: Date = new Date()
) {
  if (!(await liveState.markRunRecorded(launch._id, status))) {
    return;
  }
  await recordClaimedRun(launch, status, finishedAt);
}

/**
 * Records a run whose outcome the caller already claimed in live state (as
 * `markRunRecorded` does): an abandoned Launch claims it with its error.
 */
export async function recordClaimedRun(
  launch: Launch,
  status: LaunchRunStatus,
  finishedAt: Date = new Date()
) {
  workerMetrics.observeLaunchFinished(status);
  // only an interrupted run tells why: a Launch that failed or finished and
  // was then stopped keeps its cause in the live state alone
  const interruptCause =
    status === "interrupted"
      ? await liveState.interruptCause(launch._id)
      : null;
  await storeLaunchStatus(launch._id, status, interruptCause);
  planArchive(launch._id);
  // a Test Case waits for this Launch's end (ADR 0040)
  if (launch.calledVia === "test") {
    planTestResult(launch._id, status);
  }

  const { project, pipeline, launchedBy, scope, launchedAt } = launch;
  if (launchedBy?._id) {
    notify(
      USER_ROOM(launchedBy._id),
      "launch_ended" satisfies PipelineEventType,
      new LaunchEndedEvent({
        launch: launch._id,
        status,
        ...(interruptCause && { interruptCause }),
      })
    );
  }

  if (!countsInStats(launch)) {
    return;
  }
  // a Launch that ended still queued (interrupted or abandoned) never ran:
  // its whole life is queue wait, and its run time is zero
  const startedAt = launch.startedAt ?? finishedAt;
  streams.pipeline.runs.launches.send({
    launchedAt,
    startedAt,
    finishedAt,
    launch: launch._id,
    project: project?._id,
    pipeline: pipeline.name,
    launchedBy: launchedBy?._id,
    scope: scope?.id,
    ...origin(launch),
    status,
    ...(interruptCause && { interruptCause }),
    queuedMs: toMs(startedAt.getTime() - launchedAt.getTime()),
    durationMs: toMs(finishedAt.getTime() - startedAt.getTime()),
  });
}

// A Launch keeps the status it ended with, and why it was interrupted; one
// that has a status keeps both. A failing write is logged: the live state and
// launch_runs still know them.
async function storeLaunchStatus(
  launch: string,
  status: LaunchRunStatus,
  interruptCause: InterruptCause | null
) {
  try {
    await mongo.launches.updateOne(
      { _id: launch, status: { $exists: false } },
      { $set: { status, ...(interruptCause && { interruptCause }) } }
    );
  } catch (e) {
    // a driver error can carry the connection string: log its code only
    logger.error(
      { code: (e as { code?: unknown })?.code },
      `Can't store the status of launch ${launch}`
    );
  }
}

/**
 * Records an interrupted Launch at the interrupt time: the open execution of
 * each of the given Nodes (all of them by default) and the Launch's run.
 * Whatever was recorded before wins.
 */
export async function recordInterrupted(
  launch: Launch,
  interruptedAt: Date,
  nodes: string[] = [...launch.pipeline.nodes.keys()]
) {
  for (const node of nodes) {
    await recordNodeExecution(launch, node, "interrupted", interruptedAt);
  }
  await recordLaunchRun(launch, "interrupted", interruptedAt);
}
