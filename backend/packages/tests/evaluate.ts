import isEqual from "lodash/isEqual";
import { Check } from "models/test-case";
import { CheckResult } from "models/test-run";
import { runInNewContext } from "node:vm";
import { Primitive } from "types/primitive";

/** The longest value a result keeps; a longer one is cut. */
export const MAX_ACTUAL_LENGTH = 10_000;

/** How long a `matches` Check may take: a pattern can backtrack for ever. */
const MATCH_TIMEOUT_MS = 500;

/** The types whose value is a file: a result keeps only that it was produced. */
const FILE_TYPES = new Set(["image", "image[]", "archive", "audio", "video"]);

function isProduced(value: unknown) {
  return value !== undefined && value !== null && value !== "";
}

/**
 * Whether the text matches the pattern, in a context of its own with a time
 * limit, so a pattern that backtracks without end fails the Check instead of
 * holding the worker.
 */
function matches(pattern: string, text: string): boolean {
  try {
    return (
      runInNewContext(
        "new RegExp(pattern).test(text)",
        { pattern, text },
        { timeout: MATCH_TIMEOUT_MS }
      ) === true
    );
  } catch {
    return false;
  }
}

function holds({ kind, expected }: Check, type: string, value: unknown) {
  // a json output that is "" is a value to compare, though not "produced"
  if (kind === "equals" && type === "json" && value === "") {
    try {
      return JSON.parse(expected as string) === "";
    } catch {
      return false;
    }
  }
  if (!isProduced(value)) {
    return false;
  }
  switch (kind) {
    case "produced":
      return true;
    case "equals":
      if (type === "json") {
        try {
          return isEqual(value, JSON.parse(expected as string));
        } catch {
          return false;
        }
      }
      return value === expected;
    case "contains":
      return typeof value === "string" && value.includes(String(expected));
    case "matches":
      return typeof value === "string" && matches(String(expected), value);
  }
}

/** What a result keeps of an output's value: scalars, and json as text. */
function actualOf(
  type: string,
  value: unknown
): Pick<CheckResult, "actual" | "cut"> {
  if (type === "json" && value === "") {
    return { actual: '""' };
  }
  if (!isProduced(value) || FILE_TYPES.has(type)) {
    return {};
  }
  const actual =
    type === "json" || typeof value === "object"
      ? JSON.stringify(value)
      : (value as Primitive);
  if (typeof actual === "string" && actual.length > MAX_ACTUAL_LENGTH) {
    return { actual: actual.slice(0, MAX_ACTUAL_LENGTH), cut: true };
  }
  return { actual };
}

/**
 * The verdict of each Check on the outputs a Launch ended with (`state()`:
 * json parsed, the rest raw; an output never produced has no key). `types`
 * are the output types of the pipeline the Launch ran; a Check on an output
 * it doesn't have fails (ADR 0040).
 */
export function evaluateChecks(
  types: Map<string, unknown>,
  checks: Check[],
  outputs: Map<string, unknown>
): CheckResult[] {
  return checks.map((check) => {
    const { output, kind, expected } = check;
    const type = types.get(output) as string | undefined;
    const value = outputs.get(output);
    return new CheckResult({
      output,
      kind,
      ...(kind === "produced" ? {} : { expected }),
      passed: !!type && holds(check, type, value),
      ...(type ? actualOf(type, value) : {}),
    });
  });
}
