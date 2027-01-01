import { Expose, Type } from "class-transformer";

/**
 * What a Project's Test Cases say about a Deploy Draft (ADR 0040,
 * backend/models/test-gate.ts): only `passed` lets it be published without
 * an admin's override.
 */
export type DraftTestsStatus =
  | "passed"
  | "failed"
  | "not-run"
  | "stale"
  | "running";

export const DRAFT_TESTS_LABELS: Record<DraftTestsStatus, string> = {
  passed: "Passed",
  failed: "Failed",
  "not-run": "Not run",
  stale: "Stale",
  running: "Running",
};

/** The test state of a Draft of a Project that has Test Cases. */
export class DraftTests {
  @Expose()
  @Type(() => String)
  status!: DraftTestsStatus;

  /** Why the Draft can't be published, in a few words. */
  @Expose()
  @Type(() => String)
  reason?: string;

  /** The run the state comes from, and when it started. */
  @Expose()
  @Type(() => String)
  run?: string;

  @Expose()
  @Type(() => Date)
  ranAt?: Date;

  @Expose()
  @Type(() => Number)
  passed?: number;

  @Expose()
  @Type(() => Number)
  total?: number;

  /** The names of the cases that did not pass, the first ten. */
  @Expose()
  @Type(() => String)
  failed?: string[];
}

/**
 * The Draft's test state when it keeps the Draft from being published without
 * an admin's override, else null (ADR 0040).
 */
export function unpassedTests(
  draft: { tests?: DraftTests } | null | undefined,
): DraftTests | null {
  const tests = draft?.tests;
  return tests && tests.status !== "passed" ? tests : null;
}

/** What the tests said when a Deploy version was published from a Draft. */
export class DeployTests {
  @Expose()
  @Type(() => String)
  status!: DraftTestsStatus;

  @Expose()
  @Type(() => Date)
  ranAt?: Date;

  @Expose()
  @Type(() => Number)
  passed?: number;

  @Expose()
  @Type(() => Number)
  total?: number;

  /** An admin published it though the tests had not passed. */
  @Expose()
  @Type(() => Boolean)
  override?: boolean;
}

/** How many of a run's cases passed, as "3/4"; empty without a run. */
export function testsCount({
  passed,
  total,
}: Pick<DraftTests, "passed" | "total">): string {
  return total ? `${passed ?? 0}/${total}` : "";
}
