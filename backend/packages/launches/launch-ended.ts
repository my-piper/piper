import { notify } from "app/io";
import { streams } from "app/streams";
import { USER_ROOM } from "consts/rooms";
import { differenceInSeconds } from "date-fns";
import { LaunchEndedEvent, PipelineEvent } from "models/events";
import { InterruptCause } from "models/interrupt-cause";
import { Launch } from "models/launch";
import { LaunchRunStatus } from "models/launch-run";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { PipelineEventType } from "types/pipeline";
import { createLogger } from "utils/logger";
import { mapTo } from "utils/transform";
import { planArchive } from "./archive-launch";
import { launchHistory } from "./history";
import { liveState } from "./live-state";
import { recordNodeExecution, sendLaunchRun } from "./run-metrics";
import { leaveScope } from "./scope";
import { planTestResult } from "./test-result";

const logger = createLogger("launch-ended");

/**
 * A Launch has ended with this status: everything that follows from it, in
 * one order, whichever path found the end.
 *
 * 1. The outcome is claimed in the live state: the first one wins.
 *    `claimed` tells that the caller claimed it, in one step with what its
 *    status rests on (`claimEnd`, `abandoned`).
 * 2. Its place in its Scope goes to the next Launch, before anything slower.
 * 3. The first outcome is recorded: kept on the stored Launch, which is
 *    archived (ADR 0025) and, for a Test Case, judged (ADR 0040), told to
 *    the launching user's room, whether or not the Launch notifies, so lists
 *    show its status at once, and sent to launch_runs.
 * 4. A completion is announced. One can come again after the first outcome,
 *    when a Node runs again and gives its outputs anew.
 *
 * Only a failed claim throws. What fails later is logged and made good
 * later: a missed place by the Scope's next read (ADR 0029), an archive or a
 * verdict by its sweep.
 */
export async function launchEnded(
  launch: Launch,
  status: LaunchRunStatus,
  finishedAt: Date = new Date(),
  { claimed = false }: { claimed?: boolean } = {}
): Promise<void> {
  const first =
    claimed || (await liveState.markRunRecorded(launch._id, status));
  await leaveScope(launch);
  if (first) {
    await recordOutcome(launch, status, finishedAt);
  }
  if (status === "done") {
    announceCompletion(launch, finishedAt);
  }
}

/**
 * Records an interrupted Launch at the interrupt time: the open execution of
 * each of the given Nodes (all of them by default) and the Launch's end.
 * Whatever was recorded before wins.
 */
export async function interruptedLaunchEnded(
  launch: Launch,
  interruptedAt: Date,
  nodes: string[] = [...launch.pipeline.nodes.keys()]
): Promise<void> {
  for (const node of nodes) {
    await recordNodeExecution(launch, node, "interrupted", interruptedAt);
  }
  await launchEnded(launch, "interrupted", interruptedAt);
}

async function recordOutcome(
  launch: Launch,
  status: LaunchRunStatus,
  finishedAt: Date
) {
  const { _id, launchedBy } = launch;
  workerMetrics.observeLaunchFinished(status);
  // only an interrupted run tells why: a Launch that failed or finished and
  // was then stopped keeps its cause in the live state alone
  const interruptCause = status === "interrupted" ? await readCause(_id) : null;
  await storeStatus(_id, status, interruptCause);
  planArchive(_id);
  if (launch.calledVia === "test") {
    planTestResult(_id, status);
  }
  if (launchedBy?._id) {
    notify(
      USER_ROOM(launchedBy._id),
      "launch_ended" satisfies PipelineEventType,
      new LaunchEndedEvent({
        launch: _id,
        status,
        ...(interruptCause && { interruptCause }),
      })
    );
  }
  sendLaunchRun(launch, status, finishedAt, interruptCause);
}

function announceCompletion(launch: Launch, finishedAt: Date) {
  const { _id, launchedAt, launchedBy, options } = launch;
  streams.pipeline.metrics.finished.send({
    launch: _id,
    finishedAt,
    fromStart: differenceInSeconds(finishedAt, launchedAt),
  });
  if (options?.notify && launchedBy) {
    notify(
      USER_ROOM(launchedBy._id),
      "pipeline_done" satisfies PipelineEventType,
      mapTo({ launch: _id }, PipelineEvent)
    );
  }
}

// a Launch without its cause is better than one without its record
async function readCause(launch: string): Promise<InterruptCause | null> {
  try {
    return await liveState.interruptCause(launch);
  } catch (e) {
    logger.error(e);
    return null;
  }
}

// A Launch keeps the status it ended with, and why it was interrupted; one
// that has a status keeps both. A failing write is logged: the live state and
// launch_runs still know them.
async function storeStatus(
  launch: string,
  status: LaunchRunStatus,
  interruptCause: InterruptCause | null
) {
  try {
    await launchHistory.setStatus(launch, status, interruptCause);
  } catch (e) {
    // a driver error can carry the connection string: log its code only
    logger.error(
      { code: (e as { code?: unknown })?.code },
      `Can't store the status of launch ${launch}`
    );
  }
}
