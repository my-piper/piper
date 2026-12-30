import { Expose, Type } from "utils/transform";
import merge from "lodash/merge";
import type { LaunchRunStatus } from "models/launch-run";

export class RecordTestResultJob {
  @Expose()
  @Type(() => String)
  launch: string;

  /** How the Launch ended; absent when the sweep plans it, which reads it. */
  @Expose()
  @Type(() => String)
  status?: LaunchRunStatus;

  constructor(defs: Partial<RecordTestResultJob> = {}) {
    merge(this, defs);
  }
}
