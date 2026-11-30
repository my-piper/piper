import { Expose, Transform, Type } from "core-kit/packages/transform";
import merge from "lodash/merge";
import { clickhouseDateTransformer } from "transformers/clickhouse-date";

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
