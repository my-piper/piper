import {
  clickhouseDateTransformer,
  Expose,
  Transform,
  Type,
} from "utils/transform";
import merge from "lodash/merge";
import { InterruptCause } from "./interrupt-cause";

export type LaunchRunStatus = "done" | "error" | "interrupted";

/** The statuses a Launch keeps once it ended (recordLaunchRun). */
export const ENDED_STATUSES: LaunchRunStatus[] = [
  "done",
  "error",
  "interrupted",
];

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

  // "<prefix>/<slug>" of the Deploy it was started from, "" otherwise
  @Expose()
  @Type(() => String)
  deploy: string;

  // the parent Launch and its node, "" for a top-level Launch
  @Expose()
  @Type(() => String)
  parent: string;

  @Expose()
  @Type(() => String)
  parentNode: string;

  // "<project>:<node>" hops from the top-level Launch down to the parent's node
  @Expose()
  @Type(() => String)
  callers: string[];

  @Expose()
  @Type(() => String)
  status: LaunchRunStatus;

  // why an interrupted Launch was interrupted; "" as ClickHouse reads a row
  // of any other status, or of a Launch recorded before causes were kept
  @Expose()
  @Type(() => String)
  interruptCause?: InterruptCause | "";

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
