import { toPlain } from "utils/transform";
import { Launch, LaunchInput } from "models/launch";
import { launchHistory } from "./history";
import { refersToDefault } from "./input-defaults";
import { getIOData } from "./launching";

/**
 * Stores the Launch's pipeline inputs on its document: each requested value,
 * else the input's default. A requested null is no value, as the nodes get it:
 * nothing is stored for it (#909). A default made into data from its value
 * alone is stored as `fromDefault`, without its data, which readers take from
 * the pipeline (#950). Returns the inputs stored.
 */
export async function storeLaunchInputs(
  launch: Launch
): Promise<Map<string, LaunchInput>> {
  const { _id, pipeline, launchRequest } = launch;
  const inputs = new Map<string, LaunchInput>();
  for (const [id, input] of pipeline.inputs) {
    const requested = launchRequest.inputs?.get(id);
    const value = requested === undefined ? input.default : requested;
    if (value === undefined || value === null) {
      continue;
    }
    const { type, title, order } = input;
    inputs.set(
      id,
      requested === undefined && refersToDefault(type)
        ? new LaunchInput({ title, type, order, fromDefault: true })
        : new LaunchInput({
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

  const plain = toPlain(new Launch({ inputs })) as { inputs: object };
  await launchHistory.setInputs(_id, plain.inputs);
  return inputs;
}
