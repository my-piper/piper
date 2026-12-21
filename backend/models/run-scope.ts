import { Expose, Matches, Type } from "utils/transform";
import assign from "lodash/assign";
import { SCOPE_ID } from "./project-scope";

/**
 * The concurrency Scope a Launch runs in, copied from its Project's Scope
 * when it is launched (ADR 0034). `activated` is always true on a Launch made
 * since; older Launches and their `run_launch` jobs may carry false.
 */
export class RunScope {
  // the pattern of scope.id in schemas/project.json (#1055)
  @Matches(SCOPE_ID)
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
