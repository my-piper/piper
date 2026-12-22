import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";
import { NodeExecution } from "enums/node-execution";

/**
 * Why another execution type is suggested: calls timed out, calls run close
 * to the time limit, or every call fits a faster type.
 */
export type SuggestionReason = "timeouts" | "near_limit" | "fast";

/**
 * A Pipeline Node whose execution type doesn't fit how long its script's
 * calls take, with the numbers behind the suggestion.
 */
export class ExecutionSuggestion {
  @Expose()
  @Type(() => String)
  node: string;

  @Expose()
  @Type(() => String)
  current: NodeExecution;

  @Expose()
  @Type(() => String)
  suggested: NodeExecution;

  @Expose()
  @Type(() => String)
  reason: SuggestionReason;

  // the time limits of one call under both types
  @Expose()
  @Type(() => Number)
  currentLimitMs: number;

  @Expose()
  @Type(() => Number)
  suggestedLimitMs: number;

  // the script's calls under the current type: runs, repeats and retries
  @Expose()
  @Type(() => Number)
  calls: number;

  @Expose()
  @Type(() => Number)
  timeouts: number;

  // approximate (t-digest); calls that failed otherwise are left out
  @Expose()
  @Type(() => Number)
  p95DurationMs: number;

  @Expose()
  @Type(() => Number)
  maxDurationMs: number;

  constructor(defs: Partial<ExecutionSuggestion> = {}) {
    assign(this, defs);
  }
}

export class ProjectSuggestions {
  // the days the calls were counted over
  @Expose()
  @Type(() => Number)
  days: number;

  @Expose()
  @Type(() => ExecutionSuggestion)
  suggestions: ExecutionSuggestion[] = [];

  constructor(defs: Partial<ProjectSuggestions> = {}) {
    assign(this, defs);
  }
}
