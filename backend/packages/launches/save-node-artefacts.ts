import mongo from "app/mongo";
import type { Logger } from "core-kit/packages/logger";
import sentry from "core-kit/packages/sentry";
import { toPlain } from "core-kit/packages/transform";
import { Launch, LaunchArtefact, OutputDataType } from "models/launch";
import { User } from "models/user";
import { Primitive } from "types/primitive";
import { ulid } from "ulid";
import { sid } from "utils/string";
import { getIOData } from "./launching";

/**
 * Stores an artefact for each output a Node gave. An output whose data can't
 * be read is logged and skipped.
 */
export async function saveNodeArtefacts(
  launch: Launch,
  node: string,
  outputs: { [key: string]: Primitive },
  logger: Logger
): Promise<void> {
  const { project, launchRequest, launchedBy } = launch;

  for (const [key, output] of launch.pipeline.nodes.get(node).outputs) {
    const value = outputs[key];
    if (value === undefined) {
      continue;
    }

    const { title, type } = output;

    let data: OutputDataType;

    try {
      data = await getIOData(
        launch._id,
        launchRequest.options?.bucket,
        "nodes",
        [node, key].join("_"),
        type,
        value
      );
    } catch (e) {
      logger.error(e);
      sentry.captureException(e);
      continue;
    }

    const artefact = new LaunchArtefact({
      _id: sid(),
      project: project._id,
      launch: launch._id,
      node,
      filledAt: new Date(),
      launchedBy: launchedBy
        ? (() => {
            const { _id } = launchedBy;
            return new User({ _id });
          })()
        : null,
      type,
      title,
      data,
      cursor: ulid(),
    });

    const plain = toPlain(artefact);
    await mongo.launchArtefacts.insertOne(plain as { _id: string });
  }
}
