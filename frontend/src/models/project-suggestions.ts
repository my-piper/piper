import { Expose, Type } from "class-transformer";
import "reflect-metadata";
import { NodeExecution } from "src/enums/node-execution";

// mirrors backend/models/project-suggestions.ts

/** Why another execution type is suggested for a Node. */
export type SuggestionReason = "timeouts" | "near_limit" | "fast";

/** A Node whose execution type doesn't fit how long its script's calls take. */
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

  @Expose()
  @Type(() => Number)
  currentLimitMs: number;

  @Expose()
  @Type(() => Number)
  suggestedLimitMs: number;

  @Expose()
  @Type(() => Number)
  calls: number;

  @Expose()
  @Type(() => Number)
  timeouts: number;

  @Expose()
  @Type(() => Number)
  p95DurationMs: number;

  @Expose()
  @Type(() => Number)
  maxDurationMs: number;
}

export class ProjectSuggestions {
  /** The days the calls were counted over. */
  @Expose()
  @Type(() => Number)
  days: number;

  @Expose()
  @Type(() => ExecutionSuggestion)
  suggestions: ExecutionSuggestion[] = [];
}
