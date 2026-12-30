import { Pipeline } from "models/pipeline";
import { Check, CHECK_KINDS, CheckKind } from "models/test-case";
import { PipelineIOType } from "types/pipeline";
import { Primitive, PrimitiveMap } from "types/primitive";

/** The longest regular expression a `matches` Check may hold. */
export const MAX_PATTERN_LENGTH = 500;

/** The kinds of Check an output of the type takes; media is only `produced`. */
export function checkKindsOf(type: PipelineIOType): readonly CheckKind[] {
  switch (type) {
    case "string":
      return CHECK_KINDS;
    case "boolean":
    case "integer":
    case "float":
    case "json":
      return ["produced", "equals"];
    default:
      return ["produced"];
  }
}

function isPrimitive(value: unknown): value is Primitive {
  return ["boolean", "number", "string"].includes(typeof value);
}

function isEmpty(value: unknown) {
  return value === undefined || value === null || value === "";
}

/** Whether the value is what an input or output of the type holds. */
export function fitsType(value: Primitive, type: PipelineIOType) {
  switch (type) {
    case "boolean":
      return typeof value === "boolean";
    case "integer":
      return Number.isInteger(value);
    case "float":
      return typeof value === "number" && Number.isFinite(value);
    default:
      // text, files by URL, arrays `|`-joined and json as text
      return typeof value === "string";
  }
}

export function isJson(text: string) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function isPattern(text: string) {
  try {
    new RegExp(text);
    return true;
  } catch {
    return false;
  }
}

function inputProblems(pipeline: Pipeline, inputs: PrimitiveMap): string[] {
  const problems: string[] = [];
  const declared = pipeline?.inputs ?? new Map();
  for (const [key, value] of inputs) {
    const input = declared.get(key);
    if (!input) {
      problems.push(`The pipeline has no input "${key}"`);
    } else if (isEmpty(value)) {
      // an input without a value takes the pipeline default
    } else if (!isPrimitive(value) || !fitsType(value, input.type)) {
      problems.push(`Input "${key}" must be ${input.type}`);
    } else if (input.type === "json" && !isJson(value as string)) {
      problems.push(`Input "${key}" must be valid JSON`);
    }
  }
  for (const [key, input] of declared) {
    if (input.required && isEmpty(inputs.get(key))) {
      problems.push(`Required input "${key}" has no value`);
    }
  }
  return problems;
}

function checkProblem(pipeline: Pipeline, check: Check): string | null {
  const { output: key, kind, expected } = check;
  const output = pipeline?.outputs?.get(key);
  if (!output) {
    return `The pipeline has no output "${key}"`;
  }
  if (!checkKindsOf(output.type).includes(kind)) {
    return `Output "${key}" (${output.type}) can't be checked with "${kind}"`;
  }
  switch (kind) {
    case "produced":
      return null;
    case "equals":
      if (!isPrimitive(expected) || !fitsType(expected, output.type)) {
        return `The expected value of output "${key}" must be ${output.type}`;
      }
      if (output.type === "json" && !isJson(expected as string)) {
        return `The expected value of output "${key}" must be valid JSON`;
      }
      // an empty text is what an output without a value looks like
      return expected === "" ? `Output "${key}" needs an expected value` : null;
    case "contains":
      return typeof expected === "string" && expected !== ""
        ? null
        : `Output "${key}" needs a text to look for`;
    case "matches":
      if (typeof expected !== "string" || expected === "") {
        return `Output "${key}" needs a regular expression`;
      }
      if (expected.length > MAX_PATTERN_LENGTH) {
        return `The regular expression of output "${key}" is longer than ${MAX_PATTERN_LENGTH} characters`;
      }
      return isPattern(expected)
        ? null
        : `The regular expression of output "${key}" is invalid`;
  }
}

/**
 * Why a Test Case doesn't fit a pipeline, one text per problem; empty when it
 * fits. Every required input needs a value, inputs and outputs must exist,
 * values must be of their type and a Check of a kind its output takes, once
 * per output (ADR 0040). A case is saved only when it fits the Project's
 * pipeline; a Test Run asks again for its target, which may have changed.
 */
export function fitProblems(
  pipeline: Pipeline,
  inputs: PrimitiveMap,
  checks: Check[]
): string[] {
  const problems = inputProblems(pipeline, inputs);
  const checked = new Set<string>();
  for (const check of checks) {
    if (checked.has(check.output)) {
      problems.push(`Output "${check.output}" has more than one check`);
      continue;
    }
    checked.add(check.output);
    const problem = checkProblem(pipeline, check);
    if (problem) {
      problems.push(problem);
    }
  }
  return problems;
}
