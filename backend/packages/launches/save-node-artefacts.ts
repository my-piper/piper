import type { Logger } from "utils/logger";
import sentry from "app/sentry";
import { Launch, LaunchArtefact, OutputDataType } from "models/launch";
import { User } from "models/user";
import { Primitive } from "types/primitive";
import { ulid } from "ulid";
import { sid } from "utils/string";
import { getIOData } from "./launching";
import { saveArtefact } from "./save-artefact";

/**
 * Stores an artefact for each output a Node gave. An output whose data can't
 * be read is logged and skipped. Each artefact's id is `<artefacts>_<output>`,
 * so saving again with the same `artefacts` id keeps one artefact per output.
 */
export async function saveNodeArtefacts(
  launch: Launch,
  node: string,
  outputs: { [key: string]: Primitive },
  logger: Logger,
  artefacts: string = sid()
): Promise<void> {
  const { project, launchRequest, launchedBy } = launch;

  for (const [key, output] of launch.pipeline.nodes.get(node).outputs) {
    const value = outputs[key];
    // an empty output is null: no value, no artefact (#909)
    if (value === undefined || value === null) {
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
      _id: [artefacts, key].join("_"),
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

    await saveArtefact(artefact);
  }
}
