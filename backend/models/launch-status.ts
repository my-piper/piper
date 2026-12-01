import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";
import { LaunchRunStatus } from "./launch-run";

/**
 * How a Launch is doing: it runs, it is stalled (no sign of activity for
 * LAUNCH_STALLED_GRACE_S past its active-until) or it ended with its
 * recorded status.
 */
export type LaunchStatusValue = "running" | "stalled" | LaunchRunStatus;

/** A Launch's status, as GET /api/launches and its status endpoint give it. */
export class LaunchStatus {
  @Expose()
  @Type(() => String)
  _id: string;

  @Expose()
  @Type(() => String)
  status: LaunchStatusValue;

  // until when it counts as active without another sign; null once it ended
  // or while nothing set it
  @Expose()
  @Type(() => Date)
  activeUntil: Date | null;

  constructor(defs: Partial<LaunchStatus> = {}) {
    assign(this, defs);
  }
}
