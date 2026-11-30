import { Expose, Transform, Type } from "core-kit/packages/transform";
import merge from "lodash/merge";
import { clickhouseDateTransformer } from "transformers/clickhouse-date";

export class PipelineFinishedMetric {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Transform(clickhouseDateTransformer("DateTime"))
  finishedAt: Date;

  @Expose()
  @Type(() => Number)
  fromStart: number;

  constructor(defs: Partial<PipelineFinishedMetric> = {}) {
    merge(this, defs);
  }
}
