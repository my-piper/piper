import { Expose, Transform, Type } from "class-transformer";
import assign from "lodash/assign";
import "reflect-metadata";
import { Arrange } from "src/models/arrange";
import { InputFlow } from "src/models/input-flow";
import { NodeFlow } from "src/models/node-flow";
import {
  primitiveArrayTransformer,
  primitiveTransformer,
} from "src/transformers/primitive";
import { PipelineIOType } from "src/types/pipeline";
import { Primitive } from "src/types/primitive";
import { DeployConfig } from "./deploy-config";
import { Node } from "./node";
import { OutputFlow } from "./output-flow";
import { PipelineCategory } from "./pipeline-category";

export class Start {
  @Expose()
  @Type(() => String)
  nodes!: string[];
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

  /** Frames on the canvas, by id; optional. */
  @Expose()
  @Type(() => LayoutGroup)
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
  @Type(() => InputFlow)
  flows!: Map<string, InputFlow>;

  @Expose()
  @Type(() => Arrange)
  arrange!: Arrange;

  constructor(defs: Partial<PipelineInput> = {}) {
    assign(this, defs);
  }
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
  @Type(() => OutputFlow)
  flows!: Map<string, OutputFlow>;

  @Expose()
  @Type(() => Arrange)
  arrange!: Arrange;

  constructor(defs: Partial<PipelineOutput> = {}) {
    assign(this, defs);
  }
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
  @Type(() => String)
  readme!: string;

  @Expose()
  @Type(() => Layout)
  layout!: Layout;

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
  @Type(() => String)
  script!: string;

  @Expose()
  @Type(() => PipelineCategory)
  category!: PipelineCategory;

  @Expose()
  @Type(() => Start)
  start!: Start;

  @Expose()
  @Type(() => DeployConfig)
  deploy!: DeployConfig;

  @Expose()
  @Type(() => PipelineInput)
  inputs!: Map<string, PipelineInput>;

  @Expose()
  @Type(() => PipelineOutput)
  outputs!: Map<string, PipelineOutput>;

  @Expose()
  @Type(() => NodeFlow)
  flows!: Map<string, NodeFlow>;

  @Expose()
  @Type(() => Node)
  nodes!: Map<string, Node>;
}
