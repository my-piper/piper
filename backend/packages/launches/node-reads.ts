import { DataError } from "types/errors";
import { NodeField, readLaunch } from "./reader";

/** A Node's status, state, progress or outputs; null when it has none. */
export async function nodeValue(
  launch: string,
  node: string,
  field: NodeField
): Promise<object | null> {
  return await readLaunch(launch, (view) => view.node(node, field));
}

/** A Node's inputs. */
export async function nodeInputs(
  launch: string,
  node: string
): Promise<object> {
  return await readLaunch(launch, async (view) => {
    const inputs = await view.nodeInputs(node);
    if (!inputs) {
      throw new DataError(
        (await view.summary())
          ? "Node is not found in pipeline"
          : "Launch is not found"
      );
    }
    return inputs;
  });
}
