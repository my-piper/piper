import { notify } from "core-kit/packages/io";
import { createLogger } from "core-kit/packages/logger";
import { toPlain } from "core-kit/packages/transform";
import { SetLaunchErrorsEvent } from "models/events";
import { SetLaunchErrorsJob } from "models/jobs/set-launch-errors-job";
import { liveState } from "packages/launches/live-state";
import { storeLaunchErrors } from "packages/launches/store-launch-errors";
import { USER_ROOM } from "consts/rooms";

export async function setLaunchErrors(setErrorsJob: SetLaunchErrorsJob) {
  const logger = createLogger("set-launch-errors", {
    launch: setErrorsJob.launch,
  });

  const launch = await liveState.get(setErrorsJob.launch);
  if (!launch) {
    logger.error("Launch is not found");
    return;
  }

  logger.info(`Set errors for launch ${launch._id}`);
  const errors = await storeLaunchErrors(launch._id);

  const event = toPlain(
    new SetLaunchErrorsEvent({
      launch: launch._id,
      errors,
    })
  );
  const { launchedBy } = launch;
  if (launchedBy) {
    notify(USER_ROOM(launchedBy._id), "set_errors", event);
  }
}
