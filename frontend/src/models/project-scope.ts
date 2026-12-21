import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";
import "reflect-metadata";

/**
 * A Project's concurrency Scope (backend/models/project-scope.ts, ADR 0034):
 * at most `maxConcurrent` Launches of the Project's Deploys, and of any other
 * Project with the same `id`, run at once.
 */
export class ProjectScope {
  @Expose()
  @Type(() => String)
  id!: string;

  @Expose()
  @Type(() => Number)
  maxConcurrent!: number;

  constructor(defs: Partial<ProjectScope> = {}) {
    assign(this, defs);
  }
}
