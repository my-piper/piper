import { saveArtefact } from "./save-artefact";
import { toPlain } from "utils/transform";
import { Launch, LaunchArtefact, OUTPUT_TYPES } from "models/launch";
import { User } from "models/user";
import { Primitive } from "types/primitive";
import { ulid } from "ulid";
import { sid } from "utils/string";
import { launchHistory } from "./history";
import { getIOData } from "./launching";
import { liveState } from "./live-state";

/**
 * Stores a value given to a pipeline output: its data in the live Launch, an
 * artefact, and the output on the Launch's document. Returns the artefact.
 * Storing again with the same `artefact` id keeps one artefact.
 */
export async function storeLaunchOutput(
  launch: Launch,
  key: string,
  value: Primitive,
  artefact: string = sid()
): Promise<LaunchArtefact> {
  const { type, title } = launch.pipeline.outputs.get(key);
  const { project, launchRequest, launchedBy } = launch;

  const data = await getIOData(
    launch._id,
    launchRequest.options?.bucket,
    "outputs",
    key,
    type,
    value
  );
  const rendered = (() => {
    const plain = toPlain(data);
    for (const type of Object.keys(OUTPUT_TYPES)) {
      if (data instanceof OUTPUT_TYPES[type]) {
        plain["type"] = type;
      }
    }
    return plain;
  })();
  await liveState.setOutputData(launch._id, key, rendered);

  const output = await saveArtefact(
    new LaunchArtefact({
      _id: artefact,
      project: project._id,
      launch: launch._id,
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
    })
  );

  await launchHistory.setOutput(launch._id, key, toPlain(output), rendered);
  return output;
}
