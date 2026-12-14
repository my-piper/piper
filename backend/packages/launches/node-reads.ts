import { DataError } from "types/errors";
import { Launch } from "models/launch";
import { Primitive } from "types/primitive";
import { getNodeInputs } from "packages/nodes/node-io";
import { archivedLaunch, archivedNode } from "./archived";
import { liveState } from "./live-state";

type NodeField = "status" | "state" | "progress" | "outputs";

const live = {
  status: (launch: string, node: string) => liveState.status(launch, node),
  state: (launch: string, node: string) => liveState.state(launch, node),
  progress: (launch: string, node: string) => liveState.progress(launch, node),
  outputs: (launch: string, node: string) =>
    liveState.nodeOutputs(launch, node),
};

/**
 * A Node's status, state, progress or outputs: from the live state while the
 * Launch has one, then from its archive (ADR 0025); null when it has none.
 */
export async function nodeValue(
  launch: string,
  node: string,
  field: NodeField
): Promise<object | null> {
  if (await liveState.exists(launch)) {
    return await live[field](launch, node);
  }
  return ((await archivedNode(launch, node))?.[field] as object) ?? null;
}

/** A Node's inputs, live or archived, as `nodeValue`. */
export async function nodeInputs(
  launch: string,
  node: string
): Promise<{ [key: string]: Primitive } | object> {
  const current: Launch | null = await liveState.get(launch);
  if (current) {
    const definition = current.pipeline.nodes.get(node);
    if (!definition) {
      throw new DataError("Node is not found in pipeline");
    }
    return await getNodeInputs({ launch: current, node: definition })(node);
  }
  const archived = await archivedNode(launch, node);
  if (archived) {
    return archived.inputs;
  }
  throw new DataError(
    (await archivedLaunch(launch))
      ? "Node is not found in pipeline"
      : "Launch is not found"
  );
}
