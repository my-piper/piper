import once from "lodash/once";
import { toInstance } from "utils/transform";
import { Launch, LaunchFailure } from "models/launch";
import { Pipeline, PipelineOutput } from "models/pipeline";
import { getNodeInputs } from "packages/nodes/node-io";
import { Primitive } from "types/primitive";
import { ArchivedNode, launchHistory } from "./history";
import { joinNodeInputDefaults } from "./input-defaults";
import { liveState } from "./live-state";

/** What each Node keeps of its run. */
export type NodeField = "status" | "state" | "progress" | "outputs";

/** A Node's log lines, and how many older ones were dropped. */
export type NodeLogLines = { lines: object[]; dropped: number };

/**
 * A Launch as one of its two stores has it (ADR 0025): the same questions,
 * whether it still runs or ended long ago. Each answer is read when asked.
 */
export interface LaunchView {
  /** When it was launched and its errors; null when the store lacks it. */
  summary(): Promise<{
    launchedAt: Date;
    errors: string[];
    failures: LaunchFailure[];
  } | null>;
  /** The Pipeline it ran; null when it is not kept. */
  pipeline(): Promise<Pipeline | null>;
  /** The definitions of its pipeline outputs; null when they are not kept. */
  outputTypes(): Promise<Map<string, PipelineOutput> | null>;
  /** The values of the pipeline outputs that have one. */
  outputs(): Promise<Map<string, Primitive>>;
  /** The data shown for its pipeline outputs, plain. */
  outputData(): Promise<Map<string, object>>;
  /**
   * The log lines of each of its Nodes, or of `node` alone; null when the
   * store keeps none of the Launch.
   */
  logs(node?: string): Promise<Map<string, NodeLogLines> | null>;
  /** What a Node keeps of its run; null when it has none. */
  node(id: string, field: NodeField): Promise<object | null>;
  /** A Node's inputs; null for a Node it does not know. */
  nodeInputs(id: string): Promise<object | null>;
}

/**
 * Reads a Launch from its live state while it has one, else from its archive.
 * This is the one place that decides which.
 *
 * The live state can expire while `read` works: what it read by then may be
 * missing values that were there. None of its keys expires before the Launch's
 * own (`liveState.exists`), so a Launch that is still live afterwards was read
 * whole; one that is not is read again, from its archive.
 */
export async function readLaunch<T>(
  id: string,
  read: (view: LaunchView) => Promise<T>
): Promise<T> {
  const found = await whileLive(id, () => read(liveView(id)));
  return found ? found.value : await read(archivedView(id));
}

/**
 * What `read` answers of a Launch's live state, or null when the Launch has
 * none, or lost it before `read` was through (an error of such a read is
 * dropped with it).
 */
export async function whileLive<T>(
  id: string,
  read: () => Promise<T>
): Promise<{ value: T } | null> {
  if (!(await liveState.exists(id))) {
    return null;
  }
  try {
    const value = await read();
    return (await liveState.exists(id)) ? { value } : null;
  } catch (e) {
    if (await liveState.exists(id)) {
      throw e;
    }
    return null;
  }
}

function liveView(id: string): LaunchView {
  // its state may be gone by now: the answers are then dropped (`whileLive`)
  const launch = once(async (): Promise<Launch> => {
    const found = await liveState.get(id);
    if (!found) {
      throw new Error(`The live state of launch ${id} is gone`);
    }
    return found;
  });
  return {
    summary: async () => ({
      launchedAt: (await launch()).launchedAt,
      ...(await liveState.errorsWithFailures(id)),
    }),
    pipeline: async () => (await launch()).pipeline,
    outputTypes: async () => (await launch()).pipeline.outputs ?? new Map(),
    outputs: async () => await liveState.outputs(await launch()),
    outputData: async () => await liveState.outputData(await launch()),
    logs: async (only) => {
      const logs = new Map<string, NodeLogLines>();
      for (const node of (await launch()).pipeline.nodes.keys()) {
        if (!only || node === only) {
          logs.set(node, await liveState.logs(id, node));
        }
      }
      return logs;
    },
    node: async (node, field) => {
      switch (field) {
        case "status":
          return await liveState.status(id, node);
        case "state":
          return await liveState.state(id, node);
        case "progress":
          return await liveState.progress(id, node);
        case "outputs":
          return await liveState.nodeOutputs(id, node);
      }
    },
    nodeInputs: async (node) => {
      const current = await launch();
      const definition = current.pipeline.nodes.get(node);
      return definition
        ? await getNodeInputs({ launch: current, node: definition })(node)
        : null;
    },
  };
}

type Stored = {
  _id: string;
  launchedAt: Date;
  // its pipeline's snapshot (ADR 0027)
  pipelineHash?: string;
  errors?: string[];
  failures?: object[];
  // the pipeline outputs, only once the archive is complete
  archived?: { outputs?: object; outputData?: object };
};

// A Launch's Nodes and pipeline are archived before the archive is complete,
// and are served from then on.
function archivedView(id: string): LaunchView {
  const stored = once(
    async () =>
      await launchHistory.read<Stored>(id, [
        "launchedAt",
        "pipelineHash",
        "errors",
        "failures",
        "archived",
      ])
  );
  // only the parts asked for: a snapshot can be large
  const snapshot = async (fields?: string[]): Promise<Pipeline | null> => {
    const hash = (await stored())?.pipelineHash;
    const plain = hash ? await launchHistory.readPipeline(hash, fields) : null;
    return plain ? toInstance(plain, Pipeline) : null;
  };
  return {
    summary: async () => {
      const launch = await stored();
      return launch?.archived
        ? {
            launchedAt: launch.launchedAt,
            errors: launch.errors ?? [],
            failures: (launch.failures ?? []).map((failure) =>
              toInstance(failure, LaunchFailure)
            ),
          }
        : null;
    },
    pipeline: async () => await snapshot(),
    outputTypes: async () => {
      const pipeline = await snapshot(["outputs"]);
      return pipeline ? (pipeline.outputs ?? new Map()) : null;
    },
    outputs: async () =>
      new Map(Object.entries((await stored())?.archived?.outputs ?? {})),
    outputData: async () =>
      new Map(Object.entries((await stored())?.archived?.outputData ?? {})),
    logs: async (only) => {
      const nodes = await launchHistory.readNodes(id);
      return nodes.length > 0
        ? new Map(
            nodes
              .filter(({ node }) => !only || node === only)
              .map(({ node, logs }) => [node, logs])
          )
        : null;
    },
    node: async (node, field) =>
      ((await launchHistory.readNode(id, node))?.[field] as object) ?? null,
    nodeInputs: async (node) => {
      const archived = await launchHistory.readNode(id, node);
      return archived
        ? await withDefaults(node, archived, () =>
            snapshot(["inputs", "nodes"])
          )
        : null;
    },
  };
}

// An archived Node's inputs, with those it holds as a pipeline input's default
// read from the Launch's snapshot (#950). Without the snapshot, the Launch is
// being deleted: they are left out.
async function withDefaults(
  node: string,
  { inputs, inputDefaults }: ArchivedNode,
  snapshot: () => Promise<Pipeline | null>
): Promise<object> {
  // a Node truncated by the archive has no `inputDefaults`
  const pipeline = inputDefaults ? await snapshot() : null;
  return pipeline
    ? joinNodeInputDefaults(
        pipeline,
        node,
        inputs as { [key: string]: Primitive },
        inputDefaults
      )
    : inputs;
}
