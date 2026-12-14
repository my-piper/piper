import { Expose, Type } from "utils/transform";
import merge from "lodash/merge";

export class ArchiveLaunchJob {
  @Expose()
  @Type(() => String)
  launch: string;

  // found abandoned by the sweep: end it first (#900)
  @Expose()
  @Type(() => Boolean)
  abandoned?: boolean;

  constructor(defs: Partial<ArchiveLaunchJob> = {}) {
    merge(this, defs);
  }
}
