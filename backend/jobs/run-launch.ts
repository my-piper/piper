import { createLogger } from "utils/logger";
import { DelayedError, Job } from "app/queue";
import { kick } from "packages/launches";
import { liveState } from "packages/launches/live-state";
import { turnInScope } from "packages/launches/scope";
import { RunLaunchJob } from "models/run-launch";
import { RunLaunchJobResult } from "types/launch";

export async function runLaunch(runJob: RunLaunchJob, job: Job) {
  const logger = createLogger("run-launch", {
    launch: runJob.launch,
  });

  logger.info("Check if pipeline can run");

  // an ended Launch (interrupted, abandoned) stops waiting: it neither keeps
  // beating nor starts
  if (await liveState.hasEnded(runJob.launch)) {
    logger.info("Launch ended while it waited");
    return RunLaunchJobResult.LAUNCH_ENDED;
  }

  // a job run again after its Launch started (a stalled job's retry) leaves
  // it: it would plan its start Nodes twice, or queue it in its scope again
  const launch = await liveState.get(runJob.launch);
  if (!launch) {
    logger.error("Launch is not found");
    return RunLaunchJobResult.LAUNCH_NOT_FOUND;
  }
  if (launch.startedAt) {
    logger.info("Launch has started already");
    return RunLaunchJobResult.LAUNCH_STARTED;
  }

  await liveState.beat(runJob.launch);

  const wait = await turnInScope(runJob.launch, runJob.scope);
  if (wait > 0) {
    logger.debug("Continue wait in scope queue");
    await job.moveToDelayed(Date.now() + wait, job.token);
    throw new DelayedError();
  }

  logger.info("Pipeline can run");

  await kick(launch);
  return RunLaunchJobResult.RUN_LAUNCH;
}
