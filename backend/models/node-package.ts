import { Expose, Transform, Type } from "core-kit/packages/transform";
import assign from "lodash/assign";
import { objectsMapTransformer } from "transformers/map";
import { Node } from "./node";

export class NodePackage {
  @Expose()
  @Type(() => String)
  _id: string;

  @Expose()
  @Type(() => String)
  title: string;

  @Expose()
  @Type(() => String)
  description: string;

  @Expose()
  @Type(() => String)
  author: string;

  @Expose()
  @Type(() => String)
  url: string;

  @Expose()
  @Type(() => Number)
  version: number;

  @Expose()
  @Type(() => String)
  readme: string;

  @Expose()
  @Type(() => Boolean)
  public: boolean;

  @Expose()
  @Transform(objectsMapTransformer(Node))
  nodes: Map<string, Node>;

  @Expose()
  @Type(() => String)
  cursor: string;

  constructor(defs: Partial<NodePackage> = {}) {
    assign(this, defs);
  }
}

/** A Node Package as the admin list shows it, with how many Nodes it has. */
export class ListedNodePackage extends NodePackage {
  @Expose()
  @Type(() => Number)
  nodeCount: number;
}

export class NodePackageUpdates {
  @Expose()
  @Type(() => String)
  errors: string;

  @Expose()
  @Type(() => NodePackage)
  current: NodePackage;

  @Expose()
  @Type(() => NodePackage)
  updated: NodePackage;

  constructor(defs: Partial<NodePackageUpdates> = {}) {
    assign(this, defs);
  }
}

export class NodePackageUpdatesState {
  @Expose()
  @Type(() => String)
  status?: "checking" | "updating";

  @Expose()
  @Type(() => NodePackageUpdates)
  updates: NodePackageUpdates[];

  constructor(defs: Partial<NodePackageUpdatesState> = {}) {
    assign(this, defs);
  }
}
