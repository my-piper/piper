import { notify } from "app/io";
import { queues } from "app/queues";
import { streams } from "app/streams";
import { USER_ROOM } from "consts/rooms";
import { differenceInSeconds } from "date-fns";
import { PipelineEvent } from "models/events";
import { Launch } from "models/launch";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { createLogger } from "utils/logger";
import { mapTo } from "utils/transform";
import { requiredOutputs } from "./finished";
import { liveState } from "./live-state";
import { recordClaimedRun } from "./run-metrics";
import { leaveScope } from "./scope";

const logger = createLogger("end-launch");

/** The error of a Launch that ended without giving a pipeline output. */
export const NO_OUTPUT_ERROR = "The launch ended without any output";
/** The error of a Launch with no output to give that completed no Node. */
export const NOTHING_RAN_ERROR = "The launch ended before any node completed";

/**
 * A job of the Launch's Node has ended for good, whatever it came to: it
 * leaves the Launch's list of planned jobs, and when it was the last one the
 * Launch ends (ADR 0035). A failure here never fails the job, whose Node is
 * decided already: the sweep ends the Launch later, as `error` when the job
 * could not leave the list.
 */
export async function nodeJobEnded(id: string, job: string): Promise<void> {
  try {
    if (!(await liveState.jobEnded(id, job))) {
      return;
    }
    const launch = await liveState.get(id);
    if (launch) {
      await endLaunch(launch);
    }
  } catch (e) {
    logger.error(e);
  }
}

/**
 * Ends a Launch that has nothing left to run (ADR 0035): as `done` with the
 * outputs it has, even when a required one has no value, or as `error` when
 * it produced nothing. The caller knows its list of planned jobs is empty.
 * Answers false when it ended meanwhile: the first outcome stays.
 */
export async function endLaunch(
  launch: Launch,
  finishedAt: Date = new Date()
): Promise<boolean> {
  const { _id } = launch;
  const outputs = await liveState.outputs(launch);
  const missing = requiredOutputs(launch).filter((key) => !outputs.has(key));

  // errors without a recorded run: a worker died while it failed the Launch
  const failed = (await liveState.errors(_id)).length > 0;
  const message =
    failed || outputs.size > 0 ? null : await producedNothing(launch);
  const status = failed || message !== null ? "error" : "done";

  if (!(await liveState.claimEnd(_id, status, message))) {
    return false;
  }
  logger.info(`Launch ${_id} has nothing left to run: ${status}`);

  if (status === "done") {
    streams.pipeline.metrics.finished.send({
      launch: _id,
      finishedAt,
      fromStart: differenceInSeconds(finishedAt, launch.launchedAt),
    });
    if (missing.length > 0) {
      logger.info(`Launch ${_id} gave no ${missing.join(", ")}`);
      workerMetrics.observeOutputsMissing(launch.project?._id);
    }
  }
  if (message !== null) {
    // stored at once and told to the user, as a failed Node's error is
    queues.launches.errors.set.plan({ launch: _id });
  }
  await recordClaimedRun(launch, status, finishedAt);

  if (status === "done" && launch.options?.notify && launch.launchedBy) {
    notify(
      USER_ROOM(launch.launchedBy._id),
      "pipeline_done",
      mapTo({ launch: _id }, PipelineEvent)
    );
  }

  try {
    await leaveScope(launch);
  } catch (e) {
    // the scope drops the ended Launch on its next read
    logger.error(e);
  }
  return true;
}

// Why a Launch that gave no pipeline output failed, or null when it had none
// to give: a run of single Nodes, or a pipeline with no output fed by a Flow,
// has done its work once a Node completed.
async function producedNothing(launch: Launch): Promise<string | null> {
  const single = launch.launchRequest?.inclusive?.nodes?.length > 0;
  if (!single && requiredOutputs(launch).length > 0) {
    return NO_OUTPUT_ERROR;
  }
  const nodes = await liveState.nodesProgress(launch._id, [
    ...launch.pipeline.nodes.keys(),
  ]);
  const completed = [...nodes.values()].some(
    ({ status }) => status?.state === "done"
  );
  return completed ? null : NOTHING_RAN_ERROR;
}
