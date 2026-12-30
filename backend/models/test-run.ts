import {
  Expose,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  primitiveMapTransformer,
  primitiveTransformer,
  Transform,
  Type,
} from "utils/transform";
import assign from "lodash/assign";
import { Primitive, PrimitiveMap } from "types/primitive";
import { Check, CheckKind } from "./test-case";
import { User } from "./user";

/**
 * How a Test Run ended, or `running`: `passed` when every case passed,
 * `stopped` when a user stopped it (ADR 0040).
 */
export type TestRunStatus = "running" | "passed" | "failed" | "stopped";

/** The verdict on one Test Case of a run; `running` until its launch ends. */
export type TestResultStatus = "running" | "passed" | "failed" | "stopped";

/**
 * The target of a run on the saved Project. A run on a Deploy Draft has the
 * Draft's `_id` behind DRAFT_TARGET_PREFIX, so no address reads as this one.
 */
export const CANVAS_TARGET = "canvas";

const DRAFT_TARGET_PREFIX = "draft:";

/** The target of a run on the Deploy Draft with this `_id`. */
export function draftTarget(draftId: string) {
  return `${DRAFT_TARGET_PREFIX}${draftId}`;
}

/** The verdict of one Check, with what the output held. */
export class CheckResult {
  @Expose()
  @Type(() => String)
  output!: string;

  @Expose()
  @Type(() => String)
  kind!: CheckKind;

  @Expose()
  @Transform(primitiveTransformer)
  expected?: Primitive;

  @Expose()
  @Type(() => Boolean)
  passed!: boolean;

  /**
   * The output's value, json as text; absent when it had none and for files,
   * of which only "produced" is known. Long text is cut (`cut`).
   */
  @Expose()
  @Transform(primitiveTransformer)
  actual?: Primitive;

  @Expose()
  @Type(() => Boolean)
  cut?: boolean;

  constructor(defs: Partial<CheckResult> = {}) {
    assign(this, defs);
  }
}

/**
 * One Test Case in a run: the copy of the case the run took when it started,
 * the Launch it started and the verdict.
 */
export class TestResult {
  /** The `_id` of the Test Case, which may be edited or deleted since. */
  @Expose()
  @Type(() => String)
  case!: string;

  @Expose()
  @Type(() => String)
  name!: string;

  @Expose()
  @Transform(primitiveMapTransformer)
  inputs!: PrimitiveMap;

  @Expose()
  @Type(() => Check)
  checks!: Check[];

  /** The Launch of the case; none when the case didn't fit the pipeline. */
  @Expose()
  @Type(() => String)
  launch?: string;

  @Expose()
  @Type(() => String)
  status!: TestResultStatus;

  @Expose()
  @Type(() => CheckResult)
  checkResults?: CheckResult[];

  /** Why it failed besides its Checks: the Launch's errors, or that it didn't start. */
  @Expose()
  @Type(() => String)
  error?: string;

  /** Why the case didn't fit the pipeline it ran against. */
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

/**
 * The Deploy Draft a Test Run was made against: its address, and when it was
 * saved. A Draft saved again since is another `draftedAt`, so the run no
 * longer speaks for it.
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

  /** Whether it ran every case the Project had: only such a run can gate. */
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

  /** The Deploy Draft the run was made against; none for the saved Project. */
  @Expose()
  @Type(() => TestRunDraft)
  draft?: TestRunDraft;

  /**
   * The type of each output of the pipeline the run started on: the Checks
   * are judged by it, whatever the pipeline becomes.
   */
  @Expose()
  @Transform(primitiveMapTransformer)
  outputTypes?: PrimitiveMap;

  @Expose()
  @Type(() => TestResult)
  results!: TestResult[];

  constructor(defs: Partial<TestRun> = {}) {
    assign(this, defs);
  }
}

export class TestRunsFilter {
  @IsOptional()
  @Matches(/^[A-Za-z0-9]{26}$/)
  @Expose()
  @Type(() => String)
  cursor?: string;

  // the page size; the service's default without it (ADR 0028)
  @IsInt()
  @Min(1)
  @Max(100)
  @IsOptional()
  @Expose()
  @Type(() => Number)
  limit?: number;

  /** Only the runs of this target: "canvas", or "draft:<Draft _id>". */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  @Expose()
  @Type(() => String)
  target?: string;

  constructor(defs: Partial<TestRunsFilter> = {}) {
    assign(this, defs);
  }
}

/**
 * What starts a run: every case, or the one named, against the saved Project
 * or the Deploy Draft named by its `_id` ("<prefix>/<slug>" or "<slug>").
 */
export class StartTestRun {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  @Expose()
  @Type(() => String)
  draft?: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9]{26}$/)
  @Expose()
  @Type(() => String)
  case?: string;

  constructor(defs: Partial<StartTestRun> = {}) {
    assign(this, defs);
  }
}
