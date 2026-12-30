import {
  Expose,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  primitiveMapTransformer,
  primitiveTransformer,
  Transform,
  Type,
} from "utils/transform";
import assign from "lodash/assign";
import { Primitive, PrimitiveMap } from "types/primitive";
import { User } from "./user";

/**
 * How a Check judges an output: `produced` asks only for a value; the others
 * compare it with `expected`.
 */
export type CheckKind = "produced" | "equals" | "contains" | "matches";

export const CHECK_KINDS: readonly CheckKind[] = [
  "produced",
  "equals",
  "contains",
  "matches",
];

/** One assertion of a Test Case on one pipeline output (ADR 0040). */
export class Check {
  @Expose()
  @Type(() => String)
  output!: string;

  @Expose()
  @Type(() => String)
  kind!: CheckKind;

  /** What the output is compared with; json as text. Absent for `produced`. */
  @Expose()
  @Transform(primitiveTransformer)
  expected?: Primitive;

  constructor(defs: Partial<Check> = {}) {
    assign(this, defs);
  }
}

/**
 * Saved inputs of a Project's pipeline with Checks on its outputs (ADR 0040).
 * It belongs to the Project, and the canvas and every Deploy Draft share it.
 */
export class TestCase {
  @Expose()
  @Type(() => String)
  _id!: string;

  @Expose()
  @Type(() => String)
  project!: string;

  @Expose()
  @Type(() => String)
  name!: string;

  @Expose()
  @Type(() => String)
  description?: string;

  /** A value by pipeline input; arrays `|`-joined and json as text. */
  @Expose()
  @Transform(primitiveMapTransformer)
  inputs!: PrimitiveMap;

  @Expose()
  @Type(() => Check)
  checks!: Check[];

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => User)
  createdBy!: User;

  /** When it was last saved: a Test Run from before no longer speaks for it. */
  @Expose()
  @Type(() => Date)
  updatedAt!: Date;

  constructor(defs: Partial<TestCase> = {}) {
    assign(this, defs);
  }
}

/**
 * A Test Case drafted from a Launch, for the editor to name and adjust
 * before it is saved; nothing of it is stored.
 */
export class TestCaseDraft {
  /** The Project of the Launch, which the case would belong to. */
  @Expose()
  @Type(() => String)
  project!: string;

  @Expose()
  @Transform(primitiveMapTransformer)
  inputs!: PrimitiveMap;

  @Expose()
  @Type(() => Check)
  checks!: Check[];

  constructor(defs: Partial<TestCaseDraft> = {}) {
    assign(this, defs);
  }
}

/** What a user sends to create or replace a Test Case. */
export class TestCaseRequest {
  @Expose()
  @Type(() => String)
  name!: string;

  @Expose()
  @Type(() => String)
  description?: string;

  @Expose()
  @Transform(primitiveMapTransformer)
  inputs?: PrimitiveMap;

  @Expose()
  @Type(() => Check)
  checks?: Check[];

  constructor(defs: Partial<TestCaseRequest> = {}) {
    assign(this, defs);
  }
}

export class TestCasesFilter {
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

  constructor(defs: Partial<TestCasesFilter> = {}) {
    assign(this, defs);
  }
}
