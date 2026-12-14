import { notify } from "app/io";
import mongo from "app/mongo";
import { queues } from "app/queues";
import { streams } from "app/streams";
import { USER_ROOM } from "consts/rooms";
import { MemoryLimitError, TimeoutError } from "types/errors";
import { LaunchEndedEvent } from "models/events";
import { deployPath, Launch } from "models/launch";
import { LaunchRunStatus } from "models/launch-run";
import { NodeExecutionResult } from "models/node-execution-record";
import { NodeRunResult } from "models/node-run";
import { PipelineEventType } from "types/pipeline";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { createLogger } from "utils/logger";
import { secondsToMilliseconds } from "date-fns";
import { liveState } from "./live-state";

const logger = createLogger("run-metrics");

// how long after its end a Launch is archived: Nodes stopped by the end and
// the output jobs it planned write their last values meanwhile
export const ARCHIVE_DELAY = secondsToMilliseconds(10);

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
  await streams.pipeline.runs.nodes.send({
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
  await streams.pipeline.runs.executions.send({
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
  workerMetrics.observeLaunchFinished(status);
  await storeLaunchStatus(launch._id, status);
  await planArchive(launch._id);

  const { project, pipeline, launchedBy, scope, launchedAt } = launch;
  if (launchedBy?._id) {
    notify(
      USER_ROOM(launchedBy._id),
      "launch_ended" satisfies PipelineEventType,
      new LaunchEndedEvent({ launch: launch._id, status })
    );
  }

  const startedAt = launch.startedAt ?? launchedAt;
  await streams.pipeline.runs.launches.send({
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
    queuedMs: toMs(startedAt.getTime() - launchedAt.getTime()),
    durationMs: toMs(finishedAt.getTime() - startedAt.getTime()),
  });
}

// A Launch keeps the status it ended with; one that has a status keeps it. A
// failing write is logged: the live state and launch_runs still know it.
async function storeLaunchStatus(launch: string, status: LaunchRunStatus) {
  try {
    await mongo.launches.updateOne(
      { _id: launch, status: { $exists: false } },
      { $set: { status } }
    );
  } catch (e) {
    // a driver error can carry the connection string: log its code only
    logger.error(
      { code: (e as { code?: unknown })?.code },
      `Can't store the status of launch ${launch}`
    );
  }
}

// A failing plan is logged: the Launch keeps its status and live state, and
// the history shows it without its Nodes.
async function planArchive(launch: string) {
  try {
    await queues.launches.archive.plan({ launch }, { delay: ARCHIVE_DELAY });
  } catch (e) {
    logger.error(e, `Can't plan archiving launch ${launch}`);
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
