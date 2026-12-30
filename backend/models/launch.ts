import {
  Expose,
  multipleMapTransformer,
  objectsMapTransformer,
  objectTransformer,
  primitiveMapTransformer,
  toInstance,
  toPlain,
  Transform,
  TransformationType,
  Type,
} from "utils/transform";
import assign from "lodash/assign";
import { Pipeline } from "models/pipeline";
import { PipelineIOType } from "types/pipeline";
import { PrimitiveMap } from "types/primitive";
import type { ErrorKind } from "types/errors";
import { Environment } from "./environment";
import { LaunchRequest } from "./launch-request";
import { Project } from "./project";
import { RunScope } from "./run-scope";
import { User } from "./user";

export class LaunchOptions {
  @Expose()
  @Type(() => Boolean)
  notify: boolean;

  constructor(defs: Partial<LaunchOptions> = {}) {
    assign(this, defs);
  }
}

/** One hop of a Child Launch's callers: the calling project and its node. */
export function callerHop(project: string, node: string): string {
  return `${project}:${node}`;
}

/** The Deploy's address as its URL path: "<prefix>/<slug>" or "<slug>". */
export function deployPath({ prefix, slug }: LaunchDeploy): string {
  return prefix ? `${prefix}/${slug}` : slug;
}

/**
 * How a Deploy was called: through its HTTP API, as an MCP tool or as a
 * Child Launch of another Launch's node; "draft" is a test of a Deploy Draft
 * from the web app before it is published, which names no Deploy (#751);
 * "test" is the Launch of a Test Case by a Test Run (ADR 0040).
 */
export type LaunchCalledVia = "api" | "mcp" | "child" | "draft" | "test";

/** The Deploy a Launch was started from, by its address. */
export class LaunchDeploy {
  // null for an unprefixed Deploy
  @Expose()
  @Type(() => String)
  prefix: string | null;

  @Expose()
  @Type(() => String)
  slug: string;

  constructor(defs: Partial<LaunchDeploy> = {}) {
    assign(this, defs);
  }
}

/**
 * One of a Launch's errors with the Node it came from; `child` is the Child
 * Launch whose failure failed the Node, for a Deploy Node (#784), and `cause`
 * the error without Child Launch internals (#835).
 */
export class LaunchFailure {
  @Expose()
  @Type(() => String)
  node: string;

  @Expose()
  @Type(() => String)
  message: string;

  @Expose()
  @Type(() => String)
  child?: string;

  // what failed the Child Launch `child`, or what a missing Child Launch
  // means, with no Child Launch keys or ids: the error Deploy consumers see
  @Expose()
  @Type(() => String)
  cause?: string;

  // the title of `node` in the Launch's pipeline: stored by the archive
  // (ADR 0027), else set by the launches list (PAGE_PROJECTION)
  @Expose()
  @Type(() => String)
  nodeTitle?: string;

  // the Error Signature of `cause`, else of `message`: set when the Launch
  // stores its failures (signedFailure, #994); absent on older ones until
  // migration 000041 signed them
  @Expose()
  @Type(() => String)
  signature?: string;

  // who caused it: "user" for a UserError, else "app" (types/errors)
  @Expose()
  @Type(() => String)
  kind?: ErrorKind;

  constructor(defs: Partial<LaunchFailure> = {}) {
    assign(this, defs);
  }
}

/**
 * The calling Project and Node of a Child Launch, as a list shows it: the
 * last hop of its `callers`, with the Project's title when the user may open
 * the Project. Never stored.
 */
export class LaunchCaller {
  @Expose()
  @Type(() => String)
  project: string;

  @Expose()
  @Type(() => String)
  title?: string;

  @Expose()
  @Type(() => String)
  node: string;

  constructor(defs: Partial<LaunchCaller> = {}) {
    assign(this, defs);
  }
}

export abstract class OutputData {}

export class BooleanData extends OutputData {
  @Expose()
  @Type(() => Boolean)
  value: boolean;

  constructor(defs: Partial<BooleanData> = {}) {
    super();
    assign(this, defs);
  }
}

export class IntegerData extends OutputData {
  @Expose()
  @Type(() => Number)
  value: number;

  constructor(defs: Partial<IntegerData> = {}) {
    super();
    assign(this, defs);
  }
}

export class FloatData extends OutputData {
  @Expose()
  @Type(() => Number)
  value: number;

  constructor(defs: Partial<FloatData> = {}) {
    super();
    assign(this, defs);
  }
}

export class StringData extends OutputData {
  @Expose()
  @Type(() => String)
  value: string;

  @Expose()
  @Type(() => Number)
  length: number;

  constructor(defs: Partial<StringData> = {}) {
    super();
    assign(this, defs);
  }
}

export class JsonData extends OutputData {
  @Expose()
  @Transform(objectTransformer)
  value: object;

  constructor(defs: Partial<JsonData> = {}) {
    super();
    assign(this, defs);
  }
}

export class ImageData extends OutputData {
  @Expose()
  @Type(() => String)
  format: string;

  @Expose()
  @Type(() => String)
  url: string;

  @Expose()
  @Type(() => Number)
  width: number;

  @Expose()
  @Type(() => Number)
  height: number;

  constructor(defs: Partial<ImageData> = {}) {
    super();
    assign(this, defs);
  }
}

export class ImagesData extends OutputData {
  @Expose()
  @Type(() => ImageData)
  images: ImageData[];

  @Expose()
  @Type(() => Number)
  count: number;

  constructor(defs: Partial<ImagesData> = {}) {
    super();
    assign(this, defs);
  }
}

export class VideoData extends OutputData {
  @Expose()
  @Type(() => String)
  format: string;

  @Expose()
  @Type(() => String)
  url: string;

  @Expose()
  @Type(() => String)
  poster: string;

  @Expose()
  @Type(() => Number)
  width: number;

  @Expose()
  @Type(() => Number)
  height: number;

  constructor(defs: Partial<VideoData> = {}) {
    super();
    assign(this, defs);
  }
}

/** An `audio` input's or output's file; `format` is unset when unknown. */
export class AudioData extends OutputData {
  @Expose()
  @Type(() => String)
  format?: string;

  @Expose()
  @Type(() => String)
  url: string;

  constructor(defs: Partial<AudioData> = {}) {
    super();
    assign(this, defs);
  }
}

/** An `archive` input's or output's file; `format` is unset when unknown. */
export class ArchiveData extends OutputData {
  @Expose()
  @Type(() => String)
  format?: string;

  @Expose()
  @Type(() => String)
  url: string;

  constructor(defs: Partial<ArchiveData> = {}) {
    super();
    assign(this, defs);
  }
}

export const OUTPUT_TYPES = {
  boolean: BooleanData,
  integer: IntegerData,
  float: FloatData,
  string: StringData,
  json: JsonData,
  image: ImageData,
  "image[]": ImagesData,
  video: VideoData,
  audio: AudioData,
  archive: ArchiveData,
};

export type OutputDataType =
  | BooleanData
  | IntegerData
  | FloatData
  | StringData
  | JsonData
  | ImageData
  | ImagesData
  | VideoData
  | AudioData
  | ArchiveData;

/** The class of an input's or output's data, by the type stored beside it. */
const IO_DATA_TYPES: { [type: string]: new () => OutputData } = {
  ...OUTPUT_TYPES,
  "string[]": StringData,
};

/**
 * Reads `data` by the `type` of the input or output that holds it. A type
 * without a data class keeps its data as stored.
 */
function ioDataTransformer({
  value,
  obj,
  type,
}: {
  value: unknown;
  obj: { type?: string };
  type: TransformationType;
}) {
  if (value === undefined || value === null) {
    return value;
  }
  switch (type) {
    case TransformationType.PLAIN_TO_CLASS: {
      const model = IO_DATA_TYPES[obj.type];
      return model ? toInstance(value as object, model) : value;
    }
    case TransformationType.CLASS_TO_PLAIN:
      return value instanceof OutputData ? toPlain(value) : value;
    default:
      throw new Error("It is not supported");
  }
}

export class LaunchInput {
  @Expose()
  @Type(() => String)
  type?: PipelineIOType;

  @Expose()
  @Type(() => String)
  title?: string;

  @Expose()
  @Type(() => Number)
  order?: number;

  @Expose()
  @Transform(ioDataTransformer)
  data?: OutputDataType;

  // given by the pipeline input's default: stored without `data`, which is
  // read from the pipeline (#950)
  @Expose()
  @Type(() => Boolean)
  fromDefault?: boolean;

  constructor(defs: Partial<LaunchInput> = {}) {
    assign(this, defs);
  }
}

export class LaunchArtefact {
  @Expose()
  @Type(() => String)
  _id?: string;

  @Expose()
  @Type(() => String)
  project?: string;

  @Expose()
  @Type(() => String)
  launch?: string;

  @Expose()
  @Type(() => String)
  node?: string;

  @Expose()
  @Type(() => Date)
  filledAt: Date;

  @Expose()
  @Type(() => User)
  launchedBy: User;

  @Expose()
  @Type(() => String)
  type?: PipelineIOType;

  @Expose()
  @Type(() => String)
  title?: string;

  @Expose()
  @Type(() => Number)
  order?: number;

  // copied from its Pipeline Output when the Launch starts (#1133)
  @Expose()
  @Type(() => Boolean)
  launchThumbnail?: boolean;

  @Expose()
  @Transform(ioDataTransformer)
  data?: OutputDataType;

  @Expose()
  @Type(() => String)
  cursor: string;

  constructor(defs: Partial<LaunchArtefact> = {}) {
    assign(this, defs);
  }
}

export class Launch {
  @Expose()
  @Type(() => String)
  _id: string;

  @Expose()
  @Type(() => Date)
  launchedAt: Date;

  @Expose()
  @Type(() => User)
  launchedBy: User;

  @Expose()
  @Type(() => Date)
  startedAt: Date;

  @Expose()
  @Type(() => Pipeline)
  pipeline!: Pipeline;

  @Expose()
  @Type(() => LaunchRequest)
  launchRequest!: LaunchRequest;

  @Expose()
  @Type(() => Environment)
  environment!: Environment;

  @Expose()
  @Type(() => RunScope)
  scope!: RunScope;

  @Expose()
  @Type(() => LaunchOptions)
  options!: LaunchOptions;

  @Expose()
  @Type(() => Project)
  project: Project;

  // the Deploy it was started from; absent for a Project launch and for
  // launches started before Piper recorded it (#512)
  @Expose()
  @Type(() => LaunchDeploy)
  deploy?: LaunchDeploy;

  // how its Deploy was called; absent for a Project launch and for Deploy
  // launches started before Piper recorded it (#545)
  @Expose()
  @Type(() => String)
  calledVia?: LaunchCalledVia;

  @Expose()
  @Type(() => String)
  parent: string;

  // the parent's node that started this Child Launch
  @Expose()
  @Type(() => String)
  parentNode?: string;

  // the "<project>:<node>" hops from the top-level Launch down to the parent's
  // node, so the stats of a project's node find the Child Launches at any depth
  @Expose()
  @Type(() => String)
  callers?: string[];

  // 0 for a launch started by a user, parent depth + 1 for a child launch
  @Expose()
  @Type(() => Number)
  depth: number;

  // the pipeline outputs its caller awaits: a Child Launch that names them
  // finishes once they have values, instead of on every output fed by a Flow
  @Expose()
  @Type(() => String)
  awaitedOutputs?: string[];

  @Expose()
  @Type(() => String)
  comment: string;

  @Expose()
  @Type(() => String)
  errors: string[];

  // its errors with their Nodes, in the order of `errors`; absent on
  // Launches stored before #784
  @Expose()
  @Type(() => LaunchFailure)
  failures?: LaunchFailure[];

  // set by the launches list for a Child Launch, never stored
  @Expose()
  @Type(() => LaunchCaller)
  caller?: LaunchCaller;

  @Expose()
  @Type(() => String)
  url: string;

  @Expose()
  @Transform(objectsMapTransformer(LaunchInput))
  inputs!: Map<string, LaunchInput>;

  @Expose()
  @Transform(objectsMapTransformer(LaunchArtefact))
  outputs!: Map<string, LaunchArtefact>;

  @Expose()
  @Type(() => String)
  cursor: string;

  constructor(defs: Partial<Launch> = {}) {
    assign(this, defs);
  }
}

export class LaunchState {
  @Expose()
  @Type(() => Date)
  launchedAt: Date;

  @Expose()
  @Type(() => String)
  errors!: string[];

  @Expose()
  @Transform(primitiveMapTransformer)
  outputs!: PrimitiveMap;

  @Expose()
  @Transform(multipleMapTransformer<OutputData>("type", OUTPUT_TYPES))
  results!: Map<string, OutputData>;

  constructor(defs: Partial<LaunchState> = {}) {
    assign(this, defs);
  }
}

export class LaunchData {
  @Expose()
  @Type(() => Date)
  launchedAt: Date;

  @Expose()
  @Type(() => String)
  errors!: string[];

  @Expose()
  @Transform(multipleMapTransformer<OutputData>("type", OUTPUT_TYPES))
  outputs!: Map<string, OutputData>;

  constructor(defs: Partial<LaunchData> = {}) {
    assign(this, defs);
  }
}
