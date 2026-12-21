import { Expose, Matches, Type } from "utils/transform";
import assign from "lodash/assign";

export class RunScope {
  // the same pattern as Deploy.scope.id in schemas/pipeline.json
  @Matches(/^[a-z0-9_]{5,40}$/)
  @Expose()
  @Type(() => String)
  id: string;

  @Expose()
  @Type(() => Boolean)
  activated: boolean;

  @Expose()
  @Type(() => Number)
  maxConcurrent: number;

  constructor(defs: Partial<RunScope> = {}) {
    assign(this, defs);
  }
}
