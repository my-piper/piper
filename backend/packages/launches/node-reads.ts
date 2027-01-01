import { DataError } from "types/errors";
import { Launch } from "models/launch";
import { Pipeline } from "models/pipeline";
import { toInstance } from "utils/transform";
import { Primitive } from "types/primitive";
import { getNodeInputs } from "packages/nodes/node-io";
import { archivedLaunch } from "./archived";
import { ArchivedNode, launchHistory } from "./history";
import { joinNodeInputDefaults } from "./input-defaults";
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
  return (
    ((await launchHistory.readNode(launch, node))?.[field] as object) ?? null
  );
}

// An archived Node's inputs, with those it holds as a pipeline input's default
// read from the Launch's snapshot (#950). Without the snapshot, the Launch is
// being deleted: they are left out.
async function withArchivedDefaults(
  launch: string,
  node: string,
  { inputs, inputDefaults }: ArchivedNode
): Promise<object> {
  // a Node truncated by the archive has no `inputDefaults`
  if (!inputDefaults) {
    return inputs;
  }
  const hash = (await archivedLaunch(launch))?.pipelineHash;
  const pipeline = hash
    ? await launchHistory.readPipeline(hash, ["inputs", "nodes"])
    : null;
  if (!pipeline) {
    return inputs;
  }
  return joinNodeInputDefaults(
    toInstance(pipeline, Pipeline),
    node,
    inputs as { [key: string]: Primitive },
    inputDefaults
  );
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
  const archived = await launchHistory.readNode(launch, node);
  if (archived) {
    return await withArchivedDefaults(launch, node, archived);
  }
  throw new DataError(
    (await archivedLaunch(launch))
      ? "Node is not found in pipeline"
      : "Launch is not found"
  );
}
