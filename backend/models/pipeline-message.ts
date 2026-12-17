import {
  clickhouseDateTransformer,
  Expose,
  Transform,
  Type,
} from "utils/transform";
import assign from "lodash/assign";

export class PipelineMessage {
  @Expose()
  @Transform(clickhouseDateTransformer("DateTime"))
  createdAt: Date;

  @Expose()
  @Type(() => String)
  project: string;

  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  node: string;

  @Expose()
  @Type(() => String)
  type: string;

  @Expose()
  @Type(() => String)
  message: string;

  constructor(defs: Partial<PipelineMessage> = {}) {
    assign(this, defs);
  }
}
