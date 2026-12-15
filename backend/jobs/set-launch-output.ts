import { notify } from "app/io";
import { createLogger } from "utils/logger";
import { mapTo } from "utils/transform";
import { SetLaunchOutputEvent } from "models/events";
import { SetLaunchOutputJob } from "models/jobs/set-launch-output-job";
import { liveState } from "packages/launches/live-state";
import { storeLaunchOutput } from "packages/launches/store-launch-output";
import { USER_ROOM } from "consts/rooms";

export async function setLaunchOutput(job: SetLaunchOutputJob) {
  const logger = createLogger("set-launch-output", {
    launch: job.launch,
  });

  logger.info(`Set output ${job.output} in launch ${job.launch}`);
  const launch = await liveState.get(job.launch);
  if (!launch) {
    logger.error("Launch is not found");
    return;
  }

  const value = await liveState.output(launch, job.output);
  if (value === undefined) {
    logger.error("Output has no value");
    return;
  }
  if (value === null) {
    // no value given to the output: nothing to render or record (#909)
    logger.info(`Output ${job.output} is empty`);
    return;
  }

  const output = await storeLaunchOutput(
    launch,
    job.output,
    value,
    job.artefact
  );

  const { launchedBy } = launch;
  if (launchedBy) {
    const event = mapTo(
      {
        launch: launch._id,
        id: job.output,
        output,
      },
      SetLaunchOutputEvent
    );
    notify(USER_ROOM(launchedBy._id), "set_output", event);
  }
}
