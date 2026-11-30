import { Expose, Transform, Type } from "core-kit/packages/transform";
import merge from "lodash/merge";
import { clickhouseDateTransformer } from "transformers/clickhouse-date";

export type LaunchRunStatus = "done" | "error" | "interrupted";

// One launch_runs row: sent to Kafka and read back from ClickHouse, with its
// dates as UTC ClickHouse strings. The HTTP answer is launchRunResponse.
export class LaunchRun {
  @Expose()
  @Transform(clickhouseDateTransformer())
  launchedAt: Date;

  @Expose()
  @Transform(clickhouseDateTransformer())
  startedAt: Date;

  @Expose()
  @Transform(clickhouseDateTransformer())
  finishedAt: Date;

  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  project: string;

  @Expose()
  @Type(() => String)
  pipeline: string;

  @Expose()
  @Type(() => String)
  launchedBy: string;

  @Expose()
  @Type(() => String)
  scope: string;

  @Expose()
  @Type(() => String)
  status: LaunchRunStatus;

  @Expose()
  @Type(() => Number)
  queuedMs: number;

  @Expose()
  @Type(() => Number)
  durationMs: number;

  constructor(defs: Partial<LaunchRun> = {}) {
    merge(this, defs);
  }
}
