import {
  Expose,
  objectsMapTransformer,
  primitiveArrayTransformer,
  primitiveTransformer,
  Transform,
  Type,
} from "utils/transform";
import { Arrange } from "models/arrange";
import { InputFlow } from "models/input-flow";
import { NodeFlow } from "models/node-flow";
import { PipelineIOType } from "types/pipeline";
import { Primitive } from "types/primitive";
import { DeployConfig } from "./deploy-config";
import { Node } from "./node";
import { OutputFlow } from "./output-flow";
import { PipelineCategory } from "./pipeline-category";

export class Start {
  @Expose()
  @Type(() => String)
  nodes: string[];
}

/** A frame on the canvas that groups the nodes inside it. */
export class LayoutGroup {
  @Expose()
  @Type(() => String)
  title: string;

  @Expose()
  @Type(() => String)
  color?: "gray" | "blue" | "green" | "amber" | "red" | "violet";

  @Expose()
  @Type(() => Number)
  x: number;

  @Expose()
  @Type(() => Number)
  y: number;

  @Expose()
  @Type(() => Number)
  w: number;

  @Expose()
  @Type(() => Number)
  h: number;
}

export class Layout {
  @Expose()
  @Type(() => Number)
  left: number;

  @Expose()
  @Type(() => Number)
  top: number;

  @Expose()
  @Type(() => Number)
  zoom: number;

  /**
   * Frames on the canvas, by id; optional. A transformer, not `@Type`: tsx
   * emits no type metadata, without which a Map comes out empty (#1122).
   */
  @Expose()
  @Transform(objectsMapTransformer(LayoutGroup))
  groups?: Map<string, LayoutGroup>;
}

export class PipelineInput {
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
  type!: PipelineIOType;

  @Expose()
  @Type(() => Boolean)
  required!: boolean;

  @Expose()
  @Type(() => Boolean)
  multiline!: boolean;

  @Expose()
  @Type(() => String)
  icon!: string;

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
  @Transform(primitiveTransformer)
  default!: Primitive;

  @Expose()
  @Transform(primitiveArrayTransformer)
  enum!: Primitive[];

  @Expose()
  @Type(() => Boolean)
  freeform!: boolean;

  @Expose()
  @Type(() => String)
  placeholder!: string;

  @Expose()
  @Transform(objectsMapTransformer(InputFlow))
  flows!: Map<string, InputFlow>;

  @Expose()
  @Type(() => Arrange)
  arrange!: Arrange;
}

export class PipelineOutput {
  @Expose()
  @Type(() => Number)
  order!: number;

  @Expose()
  @Type(() => String)
  title!: string;

  @Expose()
  @Type(() => String)
  type!: PipelineIOType;

  @Expose()
  @Type(() => Boolean)
  multiline!: boolean;

  /** The Launch Thumbnail: shown first on the card of a Launch (#1133). */
  @Expose()
  @Type(() => Boolean)
  launchThumbnail?: boolean;

  @Expose()
  @Transform(objectsMapTransformer(OutputFlow))
  flows!: Map<string, OutputFlow>;

  @Expose()
  @Type(() => Arrange)
  arrange!: Arrange;
}

export class Pipeline {
  @Expose()
  @Type(() => String)
  name!: string;

  @Expose()
  @Type(() => Number)
  version!: number;

  @Expose()
  @Type(() => String)
  description!: string;

  @Expose()
  @Type(() => String)
  tags!: string[];

  @Expose()
  @Type(() => Layout)
  layout!: Layout;

  @Expose()
  @Type(() => String)
  readme!: string;

  @Expose()
  @Type(() => String)
  url!: string;

  @Expose()
  @Type(() => Boolean)
  checkUpdates!: boolean;

  @Expose()
  @Type(() => String)
  thumbnail!: string;

  @Expose()
  @Type(() => PipelineCategory)
  category!: PipelineCategory;

  @Expose()
  @Type(() => String)
  script!: string;

  @Expose()
  @Type(() => Start)
  start!: Start;

  @Expose()
  @Type(() => DeployConfig)
  deploy!: DeployConfig;

  @Expose()
  @Transform(objectsMapTransformer(PipelineInput))
  inputs!: Map<string, PipelineInput>;

  @Expose()
  @Transform(objectsMapTransformer(PipelineOutput))
  outputs!: Map<string, PipelineOutput>;

  @Expose()
  @Transform(objectsMapTransformer(NodeFlow))
  flows!: Map<string, NodeFlow>;

  @Expose()
  @Transform(objectsMapTransformer(Node))
  nodes: Map<string, Node>;
}
