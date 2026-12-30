import { Expose, Transform, Type, TypeHelpOptions } from "class-transformer";
import assign from "lodash/assign";
import "reflect-metadata";
import { Pipeline } from "src/models/pipeline";
import { objectTransformer } from "src/transformers/object";
import { PipelineIOType } from "src/types/pipeline";
import type { InterruptCause } from "./interrupt-cause";
import { LaunchRequest } from "./launch-request";
import type { LaunchRunStatus } from "./launch-run";
import { Project } from "./project";
import { RunScope } from "./run-scope";
import { User } from "./user";

export class LaunchesFilter {
  // a Launch's id for its Child Launches, "null" for top-level launches,
  // "child" for any Child Launch or "any" for both; unset is top-level only
  @Expose()
  @Type(() => String)
  parent?: string;

  // the parent's node that started them, with `parent`
  @Expose()
  @Type(() => String)
  parentNode?: string;

  @Expose()
  @Type(() => String)
  project?: string;

  // a Deploy's address, "<prefix>/<slug>" or "<slug>": its calls, top-level
  // and nested together
  @Expose()
  @Type(() => String)
  deploy?: string;

  // only the launches with this status
  @Expose()
  @Type(() => String)
  status?: LaunchStatusValue;

  // only the launches started at or after this time (ISO 8601)
  @Expose()
  @Type(() => String)
  since?: string;

  // only the launches with a failure of this node, "" for a failure with
  // no node (an Error Group's launches, #994)
  @Expose()
  @Type(() => String)
  failedNode?: string;

  // only the launches with a failure of this Error Signature
  @Expose()
  @Type(() => String)
  signature?: string;

  // only the launches with a failure of this kind, "user" or "app" (an Error
  // Group's `kind`)
  @Expose()
  @Type(() => String)
  kind?: ErrorKind;

  @Expose()
  @Type(() => String)
  cursor?: string;

  // the page size; the backend's default without it
  @Expose()
  @Type(() => Number)
  limit?: number;

  constructor(defs: Partial<LaunchesFilter> = {}) {
    assign(this, defs);
  }
}

/** Who caused an error: the user (a UserError) or the app (any other). */
export type ErrorKind = "user" | "app";

/**
 * How a Deploy was called: through its HTTP API, as an MCP tool or as a
 * Child Launch of another Launch's node; "draft" is a test of a Deploy Draft
 * in Piper, which names no Deploy (ADR 0021); "test" is the Launch of a Test
 * Case by a Test Run (ADR 0040).
 */
export type LaunchCalledVia = "api" | "mcp" | "child" | "draft" | "test";

/**
 * How a Launch is doing (backend models/launch-status): it runs, it is
 * stalled (no sign of activity for LAUNCH_STALLED_GRACE_S past its
 * active-until) or it ended.
 */
export type LaunchStatusValue = "running" | "stalled" | LaunchRunStatus;

export const LAUNCH_ENDED: readonly LaunchStatusValue[] = [
  "done",
  "error",
  "interrupted",
];

/** A Launch's status, as GET /api/launches/status answers it. */
export class LaunchStatus {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  status!: LaunchStatusValue;

  // null once it ended or while nothing set it
  @Expose()
  @Type(() => Date)
  activeUntil!: Date | null;

  /** Why it was interrupted: only with `interrupted`, and when known. */
  @Expose()
  @Type(() => String)
  interruptCause?: InterruptCause;
}

/** The Deploy a Launch was started from, by its address. */
export class LaunchDeploy {
  /** null for an unprefixed Deploy */
  @Expose()
  @Type(() => String)
  prefix!: string | null;

  @Expose()
  @Type(() => String)
  slug!: string;
}

/**
 * One of a Launch's errors with the Node it came from; `child` is the Child
 * Launch whose failure failed the Node, for a Deploy Node (#784).
 */
export class LaunchFailure {
  @Expose()
  @Type(() => String)
  node!: string;

  @Expose()
  @Type(() => String)
  message!: string;

  @Expose()
  @Type(() => String)
  child?: string;

  // what failed the Child Launch `child`, or what a missing Child Launch
  // means, with no Child Launch keys or ids: the error Deploy consumers see
  @Expose()
  @Type(() => String)
  cause?: string;

  /**
   * The title of `node` in the Launch's pipeline: set by GET /api/launches
   * (#939), and stored by the archive since #941, so GET /api/launches/:id has
   * it too.
   */
  @Expose()
  @Type(() => String)
  nodeTitle?: string;

  // the normalized message its Error Group is keyed by (#994); absent on
  // failures stored before it
  @Expose()
  @Type(() => String)
  signature?: string;

  // who caused it: the user (a UserError) or the app
  @Expose()
  @Type(() => String)
  kind?: ErrorKind;

  constructor(defs: Partial<LaunchFailure> = {}) {
    assign(this, defs);
  }
}

/**
 * The calling Project and Node of a Child Launch, set by GET /api/launches;
 * `title` only when the user may open that Project (#784).
 */
export class LaunchCaller {
  @Expose()
  @Type(() => String)
  project!: string;

  @Expose()
  @Type(() => String)
  title?: string;

  @Expose()
  @Type(() => String)
  node!: string;

  constructor(defs: Partial<LaunchCaller> = {}) {
    assign(this, defs);
  }
}

export class Launch {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => Date)
  launchedAt!: Date;

  @Expose()
  @Type(() => Date)
  startedAt!: Date;

  @Expose()
  @Type(() => Project)
  project: Project;

  /** `{ _id, name }`: stored as the `_id` only, the name looked up on read. */
  @Expose()
  @Type(() => User)
  launchedBy?: User;

  /** Set by a Deploy call: the run scope that limits its concurrency. */
  @Expose()
  @Type(() => RunScope)
  scope?: RunScope;

  /** Set by a Deploy call since #512: the Deploy it was started from. */
  @Expose()
  @Type(() => LaunchDeploy)
  deploy?: LaunchDeploy;

  /** Set by a Deploy call since #545: how the Deploy was called. */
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

  // "<project>:<node>" hops from the top-level Launch down to the parent's node
  @Expose()
  @Type(() => String)
  callers?: string[];

  @Expose()
  @Type(() => Number)
  depth: number;

  /** Set on a Child Launch whose caller awaits only these pipeline outputs. */
  @Expose()
  @Type(() => String)
  awaitedOutputs?: string[];

  @Expose()
  @Type(() => String)
  comment: string;

  @Expose()
  @Type(() => String)
  errors: string[];

  /** Its errors with their Nodes, in the order of `errors`; absent before #784. */
  @Expose()
  @Type(() => LaunchFailure)
  failures?: LaunchFailure[];

  /** Set by GET /api/launches on a Child Launch (#784). */
  @Expose()
  @Type(() => LaunchCaller)
  caller?: LaunchCaller;

  /** Absent on GET /api/launches, which lists no pipeline (#939). */
  @Expose()
  @Type(() => Pipeline)
  pipeline?: Pipeline;

  @Expose()
  @Type(() => LaunchRequest)
  launchRequest!: LaunchRequest;

  @Expose()
  @Type(() => LaunchInput)
  inputs!: Map<string, LaunchInput>;

  @Expose()
  @Type(() => LaunchArtefact)
  outputs!: Map<string, LaunchArtefact>;

  @Expose()
  @Type(() => String)
  cursor: string;

  /** Set by GET /api/launches (#579); absent on a Launch just started. */
  @Expose()
  @Type(() => String)
  status?: LaunchStatusValue;

  /** Set by GET /api/launches (#579); null once it ended. */
  @Expose()
  @Type(() => Date)
  activeUntil?: Date | null;

  /** Set by GET /api/launches for an interrupted Launch, when known (#980). */
  @Expose()
  @Type(() => String)
  interruptCause?: InterruptCause;

  /** Set by GET /api/launches once it finished: seconds from start to finish (#939). */
  @Expose()
  @Type(() => Number)
  fromStart?: number;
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
const IO_DATA_TYPES: {
  [type in PipelineIOType]: abstract new () => OutputData;
} = {
  boolean: BooleanData,
  integer: IntegerData,
  float: FloatData,
  string: StringData,
  "string[]": StringData,
  json: JsonData,
  image: ImageData,
  "image[]": ImagesData,
  video: VideoData,
  audio: AudioData,
  archive: ArchiveData,
};

/**
 * Picks the class of `data` by the `type` of the input or output that holds
 * it, as the backend's `ioDataTransformer` does: the data itself has no type.
 */
function ioDataType(options?: TypeHelpOptions): abstract new () => OutputData {
  const type = (options?.object as { type?: PipelineIOType } | undefined)?.type;
  return (type && IO_DATA_TYPES[type]) || OutputData;
}

export class LaunchInput {
  @Expose()
  @Type(() => String)
  title: string;

  @Expose()
  @Type(() => String)
  type: PipelineIOType;

  @Expose()
  @Type(() => Number)
  order?: number;

  @Expose()
  @Type(ioDataType)
  data?: OutputDataType;

  // given by the pipeline input's default; the backend fills in `data` for
  // one Launch and leaves such inputs out of the launches list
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
  _id: string;

  @Expose()
  @Type(() => String)
  title: string;

  @Expose()
  @Type(() => String)
  type: PipelineIOType;

  @Expose()
  @Type(() => Number)
  order?: number;

  // copied from its Pipeline Output when the Launch starts (#1133)
  @Expose()
  @Type(() => Boolean)
  launchThumbnail?: boolean;

  @Expose()
  @Type(ioDataType)
  data?: OutputDataType;

  // the key GET /api/artefacts pages by (ADR 0028)
  @Expose()
  @Type(() => String)
  cursor?: string;

  constructor(defs: Partial<LaunchArtefact> = {}) {
    assign(this, defs);
  }
}
