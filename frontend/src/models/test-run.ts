import "reflect-metadata";

import { Expose, Transform, Type } from "class-transformer";
import assign from "lodash/assign";
import { primitiveMapTransformer } from "src/transformers/primitive";
import { Primitive, PrimitiveMap } from "src/types/primitive";
import { Check, CheckKind } from "./test-case";
import { User } from "./user";

// mirrors backend/models/test-run.ts

/** How a Test Run ended, or `running`; `stopped` when a user stopped it. */
export type TestRunStatus = "running" | "passed" | "failed" | "stopped";

export const TEST_STATUS_LABELS: Record<TestRunStatus, string> = {
  running: "Running",
  passed: "Passed",
  failed: "Failed",
  stopped: "Stopped",
};

/** The badge of each status. */
export const TEST_STATUS_APPEARANCES: Record<TestRunStatus, string> = {
  running: "info",
  passed: "positive",
  failed: "negative",
  stopped: "neutral",
};

/** The verdict of one Check, with what the output held. */
export class CheckResult {
  @Expose()
  @Type(() => String)
  output!: string;

  @Expose()
  @Type(() => String)
  kind!: CheckKind;

  @Expose()
  @Transform(({ value }) => value)
  expected?: Primitive;

  @Expose()
  @Type(() => Boolean)
  passed!: boolean;

  /** The output's value, json as text; absent when it had none, and for files. */
  @Expose()
  @Transform(({ value }) => value)
  actual?: Primitive;

  /** Whether `actual` is only the start of a long value. */
  @Expose()
  @Type(() => Boolean)
  cut?: boolean;

  constructor(defs: Partial<CheckResult> = {}) {
    assign(this, defs);
  }
}

/**
 * One Test Case in a run. A run in a list holds only its case, name, status,
 * launch and end; a run read alone has the rest.
 */
export class TestResult {
  @Expose()
  @Type(() => String)
  case!: string;

  @Expose()
  @Type(() => String)
  name!: string;

  @Expose()
  @Transform(primitiveMapTransformer)
  inputs?: PrimitiveMap;

  @Expose()
  @Type(() => Check)
  checks?: Check[];

  /** The Launch of the case; none when the case didn't fit the pipeline. */
  @Expose()
  @Type(() => String)
  launch?: string;

  @Expose()
  @Type(() => String)
  status!: TestRunStatus;

  @Expose()
  @Type(() => CheckResult)
  checkResults?: CheckResult[];

  @Expose()
  @Type(() => String)
  error?: string;

  @Expose()
  @Type(() => String)
  problems?: string[];

  @Expose()
  @Type(() => Date)
  finishedAt?: Date;

  constructor(defs: Partial<TestResult> = {}) {
    assign(this, defs);
  }
}

/** The target of the runs on the saved Project. */
export const CANVAS_TARGET = "canvas";

/** The target of the runs on the Deploy Draft with this `_id`. */
export function draftTarget(draftId: string): string {
  return `draft:${draftId}`;
}

/**
 * The Deploy Draft a Test Run was made against: its address, and when it was
 * saved. A Draft saved again since has another `draftedAt`.
 */
export class TestRunDraft {
  @Expose()
  @Type(() => String)
  prefix!: string | null;

  @Expose()
  @Type(() => String)
  slug!: string;

  @Expose()
  @Type(() => Date)
  draftedAt!: Date;

  constructor(defs: Partial<TestRunDraft> = {}) {
    assign(this, defs);
  }
}

/** One execution of a Project's Test Cases against a target (ADR 0040). */
export class TestRun {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  project!: string;

  @Expose()
  @Type(() => String)
  target!: string;

  /** The Deploy Draft it was made against; none for the saved Project. */
  @Expose()
  @Type(() => TestRunDraft)
  draft?: TestRunDraft;

  /** Whether it ran every case the Project had. */
  @Expose()
  @Type(() => Boolean)
  full!: boolean;

  @Expose()
  @Type(() => String)
  status!: TestRunStatus;

  @Expose()
  @Type(() => Date)
  startedAt!: Date;

  @Expose()
  @Type(() => User)
  startedBy!: User;

  @Expose()
  @Type(() => Date)
  finishedAt?: Date;

  @Expose()
  @Type(() => TestResult)
  results!: TestResult[];

  constructor(defs: Partial<TestRun> = {}) {
    assign(this, defs);
  }
}
