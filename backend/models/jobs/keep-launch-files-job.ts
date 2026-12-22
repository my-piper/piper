import { Expose, Type } from "utils/transform";
import merge from "lodash/merge";

export class KeepLaunchFilesJob {
  @Expose()
  @Type(() => String)
  launch: string;

  constructor(defs: Partial<KeepLaunchFilesJob> = {}) {
    merge(this, defs);
  }
}
