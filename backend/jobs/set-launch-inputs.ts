// eslint-disable-next-line no-restricted-imports -- layering debt #438
import mongo from "app/mongo";
// eslint-disable-next-line no-restricted-imports -- layering debt #438
import { queues } from "app/queues";
import { notify } from "core-kit/packages/io";
import { createLogger } from "core-kit/packages/logger";
import { toPlain } from "core-kit/packages/transform";
import { SetLaunchInputsEvent } from "models/events";
import { Launch, LaunchInput } from "models/launch";
import { getIOData } from "packages/launches";
import { liveState } from "packages/launches/live-state";
import { USER_ROOM } from "consts/rooms";

queues.launches.inputs.set.process(async (job) => {
  const logger = createLogger("set-launch-inputs", {
    launch: job.launch,
  });

  logger.info(`Set inputs for launch ${job.launch}`);
  const launch = await liveState.get(job.launch);
  if (!launch) {
    logger.error("Launch is not found");
    return;
  }

  const { _id, pipeline, launchRequest, launchedBy } = launch;
  if (!pipeline.inputs) {
    logger.error("Pipeline has no inputs");
    return;
  }
  const inputs = new Map<string, LaunchInput>();
  for (const [id, input] of pipeline.inputs) {
    let value = launchRequest.inputs?.get(id);
    if (value === undefined) {
      value = input.default;
    }
    if (value !== undefined) {
      const { type, title, order } = input;
      inputs.set(
        id,
        new LaunchInput({
          title,
          type,
          order,
          data: await getIOData(
            _id,
            launchRequest.options?.bucket,
            "inputs",
            id,
            type,
            value
          ),
        })
      );
    }
  }

  await mongo.launches.updateOne(
    { _id },
    { $set: toPlain(new Launch({ inputs })) }
  );

  if (launchedBy) {
    const event = new SetLaunchInputsEvent({
      launch: launch._id,
      inputs,
    });
    notify(USER_ROOM(launchedBy._id), "set_inputs", event);
  }
});
