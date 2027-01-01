import { toInstance } from "utils/transform";
import { LaunchFailure } from "models/launch";
import { Pipeline, PipelineOutput } from "models/pipeline";
import { Primitive } from "types/primitive";
import { NotFoundError } from "types/errors";
import { launchHistory } from "./history";

/**
 * What `archive_launch` stored of a finished Launch, for the routes to serve
 * once its live state is gone (ADR 0025). Null while it is not archived.
 */
export type ArchivedLaunch = {
  _id: string;
  launchedAt: Date;
  // its pipeline's snapshot (ADR 0027), read by `archivedOutputTypes`
  pipelineHash: string;
  errors: string[];
  failures: LaunchFailure[];
  // the pipeline outputs' values and their shown data, by output
  outputs: Map<string, Primitive>;
  outputData: Map<string, object>;
};

type Stored = {
  _id: string;
  launchedAt: Date;
  // its snapshot (ADR 0027)
  pipelineHash: string;
  errors?: string[];
  failures?: object[];
  // only once the archive is complete
  archived?: { outputs?: object; outputData?: object };
};

export async function archivedLaunch(
  id: string
): Promise<ArchivedLaunch | null> {
  const stored = await launchHistory.read<Stored>(id, [
    "launchedAt",
    "pipelineHash",
    "errors",
    "failures",
    "archived",
  ]);
  if (!stored?.archived) {
    return null;
  }
  const { launchedAt, pipelineHash, errors, failures, archived } = stored;
  return {
    _id: id,
    launchedAt,
    pipelineHash,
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

/**
 * The pipeline outputs of an archived Launch, which /state types its values
 * by: read from its snapshot, so only the reads that need them pay for it.
 * A missing snapshot means the Launch is being deleted: NotFound, rather than
 * values served untyped.
 */
export async function archivedOutputTypes({
  _id,
  pipelineHash,
}: ArchivedLaunch): Promise<Map<string, PipelineOutput>> {
  const pipeline = await launchHistory.readPipeline(pipelineHash, ["outputs"]);
  if (!pipeline) {
    throw new NotFoundError(`Launch ${_id} is not found`);
  }
  return (
    toInstance(pipeline, Pipeline).outputs ?? new Map<string, PipelineOutput>()
  );
}
