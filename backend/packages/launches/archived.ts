import mongo from "app/mongo";
import { toInstance } from "utils/transform";
import { LaunchFailure } from "models/launch";
import { Pipeline, PipelineOutput } from "models/pipeline";
import { Primitive } from "types/primitive";
import type { ArchivedNode } from "./archive-launch";
import { snapshotPipeline } from "./pipeline-snapshots";

/**
 * What `archive_launch` stored of a finished Launch, for the routes to serve
 * once its live state is gone (ADR 0025). Null while it is not archived.
 */
export type ArchivedLaunch = {
  _id: string;
  launchedAt: Date;
  // the pipeline's outputs, which /state types its values by
  pipelineOutputs: Map<string, PipelineOutput>;
  errors: string[];
  failures: LaunchFailure[];
  // the pipeline outputs' values and their shown data, by output
  outputs: Map<string, Primitive>;
  outputData: Map<string, object>;
};

type Stored = {
  _id: string;
  launchedAt: Date;
  // its snapshot (ADR 0027), or the pipeline itself for a Launch archived
  // before snapshots
  pipelineHash?: string;
  pipeline?: { outputs?: object };
  errors?: string[];
  failures?: object[];
  archived: { outputs?: object; outputData?: object };
};

export async function archivedLaunch(
  id: string
): Promise<ArchivedLaunch | null> {
  const stored = await mongo.launches.findOne<Stored>(
    { _id: id, archived: { $exists: true } },
    {
      projection: {
        launchedAt: 1,
        pipelineHash: 1,
        "pipeline.outputs": 1,
        errors: 1,
        failures: 1,
        archived: 1,
      },
    }
  );
  if (!stored) {
    return null;
  }
  const { launchedAt, pipelineHash, errors, failures, archived } = stored;
  const pipeline = pipelineHash
    ? await snapshotPipeline(pipelineHash, ["outputs"])
    : stored.pipeline;
  return {
    _id: id,
    launchedAt,
    pipelineOutputs:
      toInstance(pipeline ?? {}, Pipeline).outputs ??
      new Map<string, PipelineOutput>(),
    errors: errors ?? [],
    failures: (failures ?? []).map((failure) =>
      toInstance(failure, LaunchFailure)
    ),
    outputs: new Map(Object.entries(archived.outputs ?? {})) as Map<
      string,
      Primitive
    >,
    outputData: new Map(Object.entries(archived.outputData ?? {})) as Map<
      string,
      object
    >,
  };
}

/** One archived Node of a Launch, or null. */
export async function archivedNode(
  launch: string,
  node: string
): Promise<ArchivedNode | null> {
  return await mongo.launchNodes.findOne<ArchivedNode>({
    _id: `${launch}:${node}`,
  });
}

/** The archived Nodes of a Launch, by Node. */
export async function archivedNodes(
  launch: string
): Promise<Map<string, ArchivedNode>> {
  const nodes = await mongo.launchNodes
    .find<ArchivedNode>({ launch })
    .toArray();
  return new Map(nodes.map((node) => [node.node, node]));
}
