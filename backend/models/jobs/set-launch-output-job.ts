import { Expose, Type } from "utils/transform";
import merge from "lodash/merge";

export class SetLaunchOutputJob {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  output: string;

  /** The artefact's id, made when the job is planned so a rerun writes the same one. */
  @Expose()
  @Type(() => String)
  artefact?: string;

  constructor(defs: Partial<SetLaunchOutputJob> = {}) {
    merge(this, defs);
  }
}
