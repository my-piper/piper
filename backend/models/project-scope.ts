import {
  Expose,
  IsInt,
  IsOptional,
  Matches,
  Min,
  Type,
  ValidateNested,
} from "utils/transform";
import assign from "lodash/assign";

/** The id a concurrency Scope is known by, in its Redis keys and metrics. */
export const SCOPE_ID = /^[a-z0-9_]{5,40}$/;

/**
 * A Project's concurrency Scope (ADR 0034): every Launch of the Project's
 * Deploys, at any address, queues in the Scope `id`, and at most
 * `maxConcurrent` of the Scope's Launches run at once. Saving it applies at
 * once, without a deploy.
 */
export class ProjectScope {
  @Matches(SCOPE_ID)
  @Expose()
  @Type(() => String)
  id!: string;

  @IsInt()
  @Min(1)
  @Expose()
  @Type(() => Number)
  maxConcurrent!: number;

  constructor(defs: Partial<ProjectScope> = {}) {
    assign(this, defs);
  }
}

/** What `POST /api/projects/:_id/scope` takes: `null` clears the Scope. */
export class ProjectScopeRequest {
  @IsOptional()
  @ValidateNested()
  @Expose()
  @Type(() => ProjectScope)
  scope!: ProjectScope | null;

  constructor(defs: Partial<ProjectScopeRequest> = {}) {
    assign(this, defs);
  }
}
