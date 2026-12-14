import { Expose, Type } from "utils/transform";
import merge from "lodash/merge";

export class ArchiveLaunchJob {
  @Expose()
  @Type(() => String)
  launch: string;

  constructor(defs: Partial<ArchiveLaunchJob> = {}) {
    merge(this, defs);
  }
}
