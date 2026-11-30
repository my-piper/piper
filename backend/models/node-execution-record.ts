import { Expose, Transform, Type } from "core-kit/packages/transform";
import merge from "lodash/merge";
import { clickhouseDateTransformer } from "transformers/clickhouse-date";

export type NodeExecutionResult =
  | "done"
  | "error"
  | "timeout"
  | "memory"
  | "interrupted";

// One execution of a node: its invocations (repeats and retries) up to the
// final outcome. node_runs keeps the invocations themselves.
export class NodeExecutionRecord {
  @Expose()
  @Transform(clickhouseDateTransformer())
  startedAt: Date;

  @Expose()
  @Transform(clickhouseDateTransformer())
  finishedAt: Date;

  @Expose()
  @Type(() => String)
  launch: string;

  @Expose()
  @Type(() => String)
  project: string;

  @Expose()
  @Type(() => String)
  pipeline: string;

  @Expose()
  @Type(() => String)
  node: string;

  @Expose()
  @Type(() => String)
  launchedBy: string;

  // "<prefix>/<slug>" of the Deploy it was started from, "" otherwise
  @Expose()
  @Type(() => String)
  deploy: string;

  // the parent Launch and its node, "" for a top-level Launch
  @Expose()
  @Type(() => String)
  parent: string;

  @Expose()
  @Type(() => String)
  parentNode: string;

  // "<project>:<node>" hops from the top-level Launch down to the parent's node
  @Expose()
  @Type(() => String)
  callers: string[];

  @Expose()
  @Type(() => String)
  execution: string;

  @Expose()
  @Type(() => String)
  result: NodeExecutionResult;

  // before the first invocation
  @Expose()
  @Type(() => Number)
  waitMs: number;

  // wall-clock, from the first invocation's start to the outcome
  @Expose()
  @Type(() => Number)
  durationMs: number;

  // the invocations' own time, without the delays between them
  @Expose()
  @Type(() => Number)
  activeMs: number;

  @Expose()
  @Type(() => Number)
  invocations: number;

  @Expose()
  @Type(() => Number)
  attempts: number;

  constructor(defs: Partial<NodeExecutionRecord> = {}) {
    merge(this, defs);
  }
}
