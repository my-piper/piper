import "reflect-metadata";

import { Expose, Transform, Type } from "class-transformer";
import assign from "lodash/assign";
import { primitiveMapTransformer } from "src/transformers/primitive";
import { Primitive, PrimitiveMap } from "src/types/primitive";
import { User } from "./user";

/**
 * How a Check judges an output: `produced` asks only for a value; the others
 * compare it with `expected`.
 */
export type CheckKind = "produced" | "equals" | "contains" | "matches";

export const CHECK_LABELS: Record<CheckKind, string> = {
  produced: "Is produced",
  equals: "Equals",
  contains: "Contains",
  matches: "Matches regex",
};

/**
 * The kinds of Check an output of the type takes, as the backend rules
 * (`packages/tests/fit.ts`): media is only `produced`.
 */
export function checkKindsOf(type: string): CheckKind[] {
  switch (type) {
    case "string":
      return ["produced", "equals", "contains", "matches"];
    case "boolean":
    case "integer":
    case "float":
    case "json":
      return ["produced", "equals"];
    default:
      return ["produced"];
  }
}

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
  @Transform(({ value }) => value)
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

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;

  constructor(defs: Partial<TestCase> = {}) {
    assign(this, defs);
  }
}

/**
 * A Test Case drafted from a Launch (`GET /api/launches/:id/test-case`): the
 * inputs it was given and a Check per output it produced. Nothing is stored
 * until the editor saves it.
 */
export class TestCaseDraft {
  /** The Project of the Launch. */
  @Expose()
  @Type(() => String)
  project!: string;

  @Expose()
  @Transform(primitiveMapTransformer)
  inputs!: PrimitiveMap;

  @Expose()
  @Type(() => Check)
  checks!: Check[];
}
