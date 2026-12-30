import { Expose, Type } from "class-transformer";
import assign from "lodash/assign";
import "reflect-metadata";
import type { ErrorKind } from "./launch";

// mirrors backend/models/error-groups.ts

/**
 * Where a failed Launch came from: the web app, a Deploy Draft test, a Test
 * Run, a Deploy's API or MCP tool, or another Launch's Deploy Node.
 */
export type ErrorOrigin = "ui" | "draft" | "test" | "api" | "mcp" | "child";

/**
 * The failed Launches of a Project that failed at one node with one Error
 * Signature and kind (#994).
 */
export class ErrorGroup {
  // the failed node, "" for a failure with no node (shown as "Launch")
  @Expose()
  @Type(() => String)
  node!: string;

  // the node's title in the latest failed Launch's pipeline
  @Expose()
  @Type(() => String)
  nodeTitle?: string;

  @Expose()
  @Type(() => String)
  signature!: string;

  @Expose()
  @Type(() => String)
  kind!: ErrorKind;

  // the latest failure's raw message
  @Expose()
  @Type(() => String)
  sample!: string;

  // the latest failure's root cause with no long ids (#1021, #1047)
  @Expose()
  @Type(() => String)
  summary!: string;

  // how many failed Launches it holds
  @Expose()
  @Type(() => Number)
  launches!: number;

  @Expose()
  @Type(() => Date)
  firstSeen!: Date;

  @Expose()
  @Type(() => Date)
  lastSeen!: Date;

  @Expose()
  @Type(() => String)
  origins!: ErrorOrigin[];

  constructor(defs: Partial<ErrorGroup> = {}) {
    assign(this, defs);
  }
}

/** A Project's Error Groups over a period: GET /api/projects/:id/errors. */
export class ProjectErrors {
  // the days Launches are kept: no longer period can be asked for
  @Expose()
  @Type(() => Number)
  keepDays!: number;

  // the period's first instant, as the server counted it: the drill-down's
  // `since`
  @Expose()
  @Type(() => Date)
  since!: Date;

  // the Project's failed Launches in the period and origin
  @Expose()
  @Type(() => Number)
  failedLaunches!: number;

  @Expose()
  @Type(() => ErrorGroup)
  groups!: ErrorGroup[];

  constructor(defs: Partial<ProjectErrors> = {}) {
    assign(this, defs);
  }
}
