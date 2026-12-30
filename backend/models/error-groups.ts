import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";
import type { ErrorKind } from "types/errors";

/**
 * Where a failed Launch came from: the web app ("ui"), a Deploy Draft test,
 * a Test Run, its Deploy's HTTP API or MCP tool, or another Launch's Deploy
 * Node.
 */
export const LAUNCH_ORIGINS = [
  "ui",
  "draft",
  "test",
  "api",
  "mcp",
  "child",
] as const;
export type LaunchOrigin = (typeof LAUNCH_ORIGINS)[number];

/** Which failed Launches a Project's errors count: all, top-level or called. */
export const ERRORS_ORIGINS = ["all", "direct", "called"] as const;
export type ErrorsOrigin = (typeof ERRORS_ORIGINS)[number];

/**
 * An Error Group: the failed Launches of a Project whose failures share a
 * Node, an Error Signature and a kind (GLOSSARY). `node` is "" for failures
 * with no Node (an abandoned Launch, a Launch stored before #784).
 */
export class ErrorGroup {
  @Expose()
  @Type(() => String)
  node: string;

  // the Node's title in the Launch that failed last
  @Expose()
  @Type(() => String)
  nodeTitle?: string;

  @Expose()
  @Type(() => String)
  signature: string;

  @Expose()
  @Type(() => String)
  kind: ErrorKind;

  // the raw message of the Launch that failed last
  @Expose()
  @Type(() => String)
  sample: string;

  // `sample` reduced to its root cause with no long ids, for the Errors tab
  @Expose()
  @Type(() => String)
  summary: string;

  // the failed Launches in the group
  @Expose()
  @Type(() => Number)
  launches: number;

  @Expose()
  @Type(() => Date)
  firstSeen: Date;

  @Expose()
  @Type(() => Date)
  lastSeen: Date;

  @Expose()
  @Type(() => String)
  origins: LaunchOrigin[];

  constructor(defs: Partial<ErrorGroup> = {}) {
    assign(this, defs);
  }
}

/**
 * A Project's Error Groups over a period, the most frequent first:
 * `failedLaunches` counts every failed Launch of the period, so a group's
 * share is `launches / failedLaunches`; `keepDays` is the Launch retention
 * (ADR 0024), the longest period there is data for; `since` is the period's
 * first instant as the server counted it, for the drill-down to reuse.
 */
export class ProjectErrors {
  @Expose()
  @Type(() => Number)
  keepDays: number;

  @Expose()
  @Type(() => Date)
  since: Date;

  @Expose()
  @Type(() => Number)
  failedLaunches: number;

  @Expose()
  @Type(() => ErrorGroup)
  groups: ErrorGroup[];

  constructor(defs: Partial<ProjectErrors> = {}) {
    assign(this, defs);
  }
}
