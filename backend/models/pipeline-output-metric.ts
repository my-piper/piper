import {
  clickhouseDateTransformer,
  Expose,
  Transform,
  Type,
} from "utils/transform";
import merge from "lodash/merge";

export class PipelineOutputMetric {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  output: string;

  @Expose()
  @Transform(clickhouseDateTransformer("DateTime"))
  filledAt: Date;

  @Expose()
  @Type(() => Number)
  fromStart: number;

  constructor(defs: Partial<PipelineOutputMetric> = {}) {
    merge(this, defs);
  }
}
