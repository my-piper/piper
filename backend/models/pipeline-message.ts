import { Expose, Transform, Type } from "core-kit/packages/transform";
import assign from "lodash/assign";
import { clickhouseDateTransformer } from "transformers/clickhouse-date";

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
