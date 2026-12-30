import { Expose, Type } from "utils/transform";
import assign from "lodash/assign";

/**
 * What a Project's Test Cases say about a Deploy Draft (ADR 0040): `passed`
 * is the only state that lets it be published without an override.
 * `not-run`: no full Test Run on the Draft, stopped ones aside. `stale`: the
 * Draft was saved again, or a Test Case added or edited, since the last one.
 */
export const DRAFT_TESTS_STATUSES = [
  "passed",
  "failed",
  "not-run",
  "stale",
  "running",
] as const;
export type DraftTestsStatus = (typeof DRAFT_TESTS_STATUSES)[number];

/** How many failed cases a Draft's test state names. */
export const NAMED_FAILED_CASES = 10;

/**
 * The test state of a Deploy Draft of a Project that has Test Cases, from its
 * latest full Test Run. Set on answers only, never stored with the Draft.
 */
export class DraftTests {
  @Expose()
  @Type(() => String)
  status!: DraftTestsStatus;

  // why the Draft can't be published, in a few words; none when it passed
  @Expose()
  @Type(() => String)
  reason?: string;

  // the run the state comes from: its id, when it started and how many of
  // its cases passed; none when the Draft was never run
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

  // the names of the cases that did not pass, the first NAMED_FAILED_CASES
  @Expose()
  @Type(() => String)
  failed?: string[];

  constructor(defs: Partial<DraftTests> = {}) {
    assign(this, defs);
  }
}

/**
 * What the tests said when a Deploy version was published from a Draft
 * (ADR 0040), kept with the version. A version of a Project without Test
 * Cases has none.
 */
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

  // an admin published it though the tests had not passed; who is the
  // version's `deployedBy`
  @Expose()
  @Type(() => Boolean)
  override?: boolean;

  constructor(defs: Partial<DeployTests> = {}) {
    assign(this, defs);
  }
}
