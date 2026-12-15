import mongo from "app/mongo";
import { toPlain } from "utils/transform";
import { Launch, LaunchInput } from "models/launch";
import { getIOData } from "./launching";

/**
 * Stores the Launch's pipeline inputs on its document: each requested value,
 * else the input's default. A requested null is no value, as the nodes get it:
 * nothing is stored for it (#909). Returns the inputs stored.
 */
export async function storeLaunchInputs(
  launch: Launch
): Promise<Map<string, LaunchInput>> {
  const { _id, pipeline, launchRequest } = launch;
  const inputs = new Map<string, LaunchInput>();
  for (const [id, input] of pipeline.inputs) {
    let value = launchRequest.inputs?.get(id);
    if (value === undefined) {
      value = input.default;
    }
    if (value !== undefined && value !== null) {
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
  return inputs;
}
