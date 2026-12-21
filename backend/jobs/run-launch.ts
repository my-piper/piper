import { createLogger } from "utils/logger";
import { DelayedError, Job } from "app/queue";
import { kick } from "packages/launches";
import { liveState } from "packages/launches/live-state";
import { runLaunchJobId, turnInScope } from "packages/launches/scope";
import { RunLaunchJob } from "models/run-launch";
import { RunLaunchJobResult } from "types/launch";

// BullMQ priority of a run_launch job that re-checks its Launch's turn in
// its scope; lower numbers run first, and a job with no priority before all
export const RECHECK_PRIORITY = 10;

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

  // a job planned before ADR 0031 has an id no freed slot finds: it keeps
  // looking often by itself
  const wakeable = job.id === runLaunchJobId(runJob.launch);
  await liveState.beatWaiting(runJob.launch);
  // a wake before this read is seen by it
  await liveState.takeWake(runJob.launch);

  const wait = await turnInScope(runJob.launch, runJob.scope, { wakeable });
  if (wait > 0) {
    logger.debug("Continue wait in scope queue");
    // a Launch's first pass is planned with no priority, and BullMQ takes
    // jobs without one first: a re-check goes behind every first pass, so
    // Launches waiting in a busy scope never hold up other starts (#1006).
    // Set on every re-check: a job taken again reads its priority from its
    // options, which changePriority leaves as they were
    await job.changePriority({ priority: RECHECK_PRIORITY });
    await job.moveToDelayed(Date.now() + wait, job.token);
    // a slot freed while this pass ran found the job active, not delayed, and
    // left a mark instead: the job runs again now, ahead of re-checks, as a
    // woken one does (ADR 0031)
    if (wakeable && (await liveState.takeWake(runJob.launch))) {
      logger.debug("Woken while it looked: look again");
      await job.changePriority({ priority: 0 });
      await job.promote().catch(() => undefined);
    }
    throw new DelayedError();
  }

  logger.info("Pipeline can run");

  await kick(launch);
  return RunLaunchJobResult.RUN_LAUNCH;
}
