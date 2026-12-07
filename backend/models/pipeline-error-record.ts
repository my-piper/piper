import { Expose, Transform, Type } from "utils/transform";
import { clickhouseDateTransformer } from "transformers/clickhouse-date";
import type { ErrorKind } from "types/errors";

export class PipelineErrorRecord {
  @Expose()
  @Transform(clickhouseDateTransformer("DateTime"))
  occurredAt: Date;

  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  project: string;

  @Expose()
  @Type(() => String)
  projectTitle: string;

  @Expose()
  @Type(() => String)
  node: string;

  @Expose()
  @Type(() => String)
  nodeTitle: string;

  @Expose()
  @Type(() => Number)
  attempt: number;

  @Expose()
  @Type(() => Number)
  maxAttempts: number;

  @Expose()
  @Type(() => String)
  message: string;

  // who caused it: "user" (the input or content was rejected) or "app"
  @Expose()
  @Type(() => String)
  kind: ErrorKind;
}
