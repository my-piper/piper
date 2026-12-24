import { notify } from "app/io";
import { createLogger } from "utils/logger";
import { Job } from "app/queue";
import { mapTo } from "utils/transform";
import { LAUNCH_ROOM } from "consts/rooms";
import { PipelineEvent } from "models/events";
import { Launch } from "models/launch";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { nodeJobEnded } from "packages/launches/end-launch";
import { liveState } from "packages/launches/live-state";
import { PipelineEventType } from "types/pipeline";
import { applyFailure, reportFailure } from "packages/nodes/apply-outcome";
import { runThatThrew } from "packages/nodes/failed-runs";

export async function processNodeError(
  nodeJob: ProcessNodeJob,
  err: Error,
  job: Job
) {
  const logger = createLogger("process-node", {
    launch: nodeJob.launch,
    node: nodeJob.node,
  });

  // read first so the report carries the pipeline, but report before a
  // failed read throws
  let launch: Launch | null = null;
  let read = true;
  let failure: unknown;
  try {
    launch = await liveState.get(nodeJob.launch);
  } catch (e) {
    read = false;
    failure = e;
  }
  reportFailure(nodeJob.launch, nodeJob.node, err, launch, job);
  if (!read) {
    throw failure;
  }

  if (!launch) {
    logger.error("Launch is not found");
    return;
  }

  const notifyNode = (node: string, event: PipelineEventType) => {
    notify(
      LAUNCH_ROOM(launch._id),
      event,
      mapTo({ launch: launch._id, node }, PipelineEvent)
    );
  };

  const owner = runThatThrew(err);
  await applyFailure({ launch, node: nodeJob.node, job, owner }, err, {
    logger,
    notify: { node: notifyNode },
  });
  // out of attempts: when the failure was dropped, because a later run took
  // the Node, the Launch goes on without this job. A job the queue failed as
  // stalled before its last attempt stays listed: its work is lost
  if (job.attemptsMade >= job.opts.attempts) {
    await nodeJobEnded(nodeJob.launch, job.id);
  }
}
