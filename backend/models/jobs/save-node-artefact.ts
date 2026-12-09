import { Expose, Type } from "utils/transform";
import merge from "lodash/merge";

export class SaveNodeArtefactsJob {
  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  node: string;

  /** The prefix of the artefacts' ids, made when the job is planned so a rerun writes the same ones. */
  @Expose()
  @Type(() => String)
  artefacts?: string;

  constructor(defs: Partial<SaveNodeArtefactsJob> = {}) {
    merge(this, defs);
  }
}
