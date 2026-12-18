import { notify } from "app/io";
import { createLogger } from "utils/logger";
import { SetLaunchInputsEvent } from "models/events";
import { SetLaunchInputsJob } from "models/jobs/set-launch-inputs-job";
import { liveState } from "packages/launches/live-state";
import { storeLaunchInputs } from "packages/launches/store-launch-inputs";
import { USER_ROOM } from "consts/rooms";

export async function setLaunchInputs(job: SetLaunchInputsJob) {
  const logger = createLogger("set-launch-inputs", {
    launch: job.launch,
  });

  logger.info(`Set inputs for launch ${job.launch}`);
  const launch = await liveState.get(job.launch);
  if (!launch) {
    logger.error("Launch is not found");
    return;
  }

  const { pipeline, launchedBy } = launch;
  if (!pipeline.inputs) {
    logger.error("Pipeline has no inputs");
    return;
  }
  const inputs = await storeLaunchInputs(launch);

  if (launchedBy) {
    // as stored: an input given by its default is a marker, without its
    // data (#950)
    const event = new SetLaunchInputsEvent({
      launch: launch._id,
      inputs,
    });
    notify(USER_ROOM(launchedBy._id), "set_inputs", event);
  }
}
