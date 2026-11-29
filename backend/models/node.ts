import { Expose, Transform, Type } from "core-kit/packages/transform";
import { NodeExecution } from "enums/node-execution";
import assign from "lodash/assign";
import merge from "lodash/merge";
import { objectsMapTransformer } from "transformers/map";
import { objectTransformer } from "transformers/object";
import {
  primitiveArrayTransformer,
  primitiveTransformer,
} from "transformers/primitive";
import { PipelineIOType } from "types/pipeline";
import { Primitive } from "types/primitive";
import { Arrange } from "./arrange";

export class NodeEnvironment {
  @Expose()
  @Type(() => String)
  description: string;

  @Expose()
  @Type(() => String)
  type: string;

  constructor(defs: Partial<NodeEnvironment> = {}) {
    assign(this, defs);
  }
}

export class NodeCategory {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  title: string;

  @Expose()
  @Type(() => String)
  thumbnail: string;

  @Expose()
  @Type(() => String)
  icon: string;

  @Expose()
  @Type(() => Number)
  order: number;

  toString() {
    return this._id;
  }
}

/** The Deploy a Node with source `deploy` runs as a Child Launch. */
export class NodeDeploy {
  @Expose()
  @Type(() => String)
  slug!: string;

  @Expose()
  @Type(() => String)
  prefix?: string;
}

export class NodeCatalog {
  @Expose()
  @Type(() => String)
  _id: string;

  @Expose()
  @Type(() => Number)
  version: number;

  @Expose()
  @Type(() => NodeCategory)
  category: NodeCategory;

  @Expose()
  @Type(() => String)
  package: string;

  constructor(defs: Partial<NodeCatalog>) {
    assign(this, defs);
  }
}

export class NodeProgress {
  @Expose()
  @Type(() => Number)
  total: number;

  @Expose()
  @Type(() => Number)
  processed: number;

  @Expose()
  @Type(() => Number)
  losses: number;

  constructor(defs: Partial<NodeProgress> = {}) {
    assign(this, defs);
  }
}

export class InputGroup {
  @Expose()
  @Type(() => Number)
  order!: number;

  @Expose()
  @Type(() => String)
  title!: string;

  @Expose()
  @Type(() => String)
  description!: string;
}

export class NodeInputSchema {
  @Expose()
  @Type(() => String)
  id: string;
}

export class DynamicInput {
  @Expose()
  @Type(() => String)
  group: string;

  @Expose()
  @Type(() => String)
  id: string;

  @Expose()
  @Type(() => String)
  title: string;

  @Expose()
  @Type(() => Number)
  index: number;
}

export class NodeGroups {
  @Expose()
  @Transform(objectsMapTransformer(InputGroup))
  inputs!: Map<string, InputGroup>;
}

export class NodeInput {
  @Expose()
  @Type(() => Number)
  order!: number;

  @Expose()
  @Type(() => String)
  title!: string;

  @Expose()
  @Type(() => String)
  description!: string;

  @Expose()
  @Type(() => String)
  group!: string;

  @Expose()
  @Type(() => String)
  type!: PipelineIOType;

  @Expose()
  @Type(() => String)
  icon!: string;

  @Expose()
  @Type(() => Boolean)
  required!: boolean;

  @Expose()
  @Type(() => Boolean)
  featured!: boolean;

  @Expose()
  @Type(() => DynamicInput)
  dynamic!: DynamicInput;

  @Expose()
  @Type(() => Boolean)
  cloned: boolean;

  @Expose()
  @Type(() => Boolean)
  multiline!: boolean;

  @Expose()
  @Type(() => Number)
  min!: number;

  @Expose()
  @Type(() => Number)
  max!: number;

  @Expose()
  @Type(() => Number)
  step!: number;

  @Expose()
  @Type(() => String)
  placeholder!: string;

  @Expose()
  @Transform(primitiveTransformer)
  default!: Primitive;

  @Expose()
  @Type(() => primitiveArrayTransformer)
  enum!: Primitive[];

  @Expose()
  @Type(() => Boolean)
  freeform!: boolean;

  @Expose()
  @Type(() => NodeInputSchema)
  schema!: NodeInputSchema;
}

export class NodeOutput {
  @Expose()
  @Type(() => String)
  title!: string;

  @Expose()
  @Type(() => Arrange)
  arrange!: Arrange;

  @Expose()
  @Type(() => String)
  type!: PipelineIOType;

  @Expose()
  @Type(() => String)
  format!: string;

  @Expose()
  @Type(() => String)
  language!: string;

  @Expose()
  @Type(() => String)
  schema!: string;

  @Expose()
  @Type(() => Boolean)
  featured!: boolean;
}

export class Node {
  @Expose()
  @Type(() => String)
  _id: string;

  @Expose()
  @Type(() => Number)
  version: number;

  @Expose()
  @Type(() => NodeCategory)
  category: NodeCategory;

  @Expose()
  @Type(() => String)
  icon: string;

  @Expose()
  @Type(() => Number)
  order: number;

  @Expose()
  @Type(() => String)
  package: string;

  @Expose()
  @Type(() => String)
  title: string;

  @Expose()
  @Type(() => String)
  description!: string;

  @Expose()
  @Type(() => String)
  thumbnail!: string;

  @Expose()
  @Type(() => String)
  tags!: string[];

  @Expose()
  @Type(() => String)
  source: string;

  @Expose()
  @Type(() => NodeDeploy)
  deploy?: NodeDeploy;

  @Expose()
  @Type(() => Boolean)
  locked: boolean;

  @Expose()
  @Type(() => String)
  execution!: NodeExecution;

  @Expose()
  @Type(() => String)
  script: string;

  @Expose()
  @Type(() => String)
  app: string;

  /** Runs the Node in its own process, apart from concurrent Launches. */
  @Expose()
  @Type(() => Boolean)
  isolated?: boolean;

  @Expose()
  @Type(() => Arrange)
  arrange: Arrange;

  @Expose()
  @Type(() => NodeGroups)
  groups!: NodeGroups;

  @Expose()
  @Transform(objectsMapTransformer(NodeInput))
  inputs: Map<string, NodeInput>;

  @Expose()
  @Transform(objectsMapTransformer(NodeOutput))
  outputs: Map<string, NodeOutput>;

  @Expose()
  @Type(() => NodeCatalog)
  catalog!: NodeCatalog;

  @Expose()
  @Transform(objectsMapTransformer(NodeEnvironment))
  environment!: Map<string, NodeEnvironment>;
}

/** A Node as the catalog lists it, with the title of its Node Package. */
export class CatalogNode extends Node {
  @Expose()
  @Type(() => String)
  packageTitle?: string;
}

export class NodeStatus {
  @Expose()
  @Type(() => String)
  state: "running" | "done" | "error";

  @Expose()
  @Type(() => String)
  error: string;

  constructor(defs: Partial<NodeStatus> = {}) {
    merge(this, defs);
  }
}

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export class NodeLog {
  @Expose()
  @Type(() => String)
  level: LogLevel;

  @Expose()
  @Type(() => String)
  message: string;

  @Expose()
  @Type(() => Number)
  attempt: number;

  // milliseconds since the epoch; missing on lines stored before it was kept
  @Expose()
  @Type(() => Number)
  ts?: number;
}

// a Node Log line in the logs of a whole launch, tagged with its node
export class LaunchLog extends NodeLog {
  @Expose()
  @Type(() => String)
  node: string;
}

export class LaunchLogs {
  // false once the launch's live state, and its logs with it, has expired
  @Expose()
  @Type(() => Boolean)
  available: boolean;

  @Expose()
  @Type(() => LaunchLog)
  logs: LaunchLog[];

  // lines dropped per node to keep each node under the line limit
  @Expose()
  @Transform(objectTransformer)
  dropped: Record<string, number>;

  constructor(defs: Partial<LaunchLogs> = {}) {
    assign(this, defs);
  }
}

export class NodeToUpdate {
  @Expose()
  @Transform(objectTransformer)
  current: object;

  @Expose()
  @Transform(objectTransformer)
  changes: object;

  @Expose()
  @Type(() => Node)
  updated: Node;
}

export class PipelineNodeUpdates {
  @Expose()
  @Transform(objectsMapTransformer(NodeToUpdate))
  updates: Map<string, NodeToUpdate>;
}
