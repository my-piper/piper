import { DataError } from "types/errors";
import isPlainObject from "lodash/isPlainObject";
import { Deploy } from "models/deploy";
import { deploySockets } from "packages/deploy/deploy-sockets";
import { PipelineIOType } from "types/pipeline";
import { Primitive } from "types/primitive";
import { isList, joinList } from "./io-types";

// the value a scalar input takes, by its type; an unknown type takes any
// boolean, number or string
const SCALARS: Record<string, [string, (value: unknown) => boolean]> = {
  boolean: ["a boolean", (value) => typeof value === "boolean"],
  integer: ["an integer", (value) => Number.isInteger(value)],
  float: ["a number", (value) => Number.isFinite(value)],
  string: ["a string", (value) => typeof value === "string"],
  image: ["a URL", (value) => typeof value === "string"],
  audio: ["a URL", (value) => typeof value === "string"],
  video: ["a URL", (value) => typeof value === "string"],
  archive: ["a URL", (value) => typeof value === "string"],
};

const ANY_PRIMITIVE: [string, (value: unknown) => boolean] = [
  "a boolean, number or string",
  (value) => ["boolean", "number", "string"].includes(typeof value),
];

function launchValue(id: string, type: PipelineIOType, value: unknown) {
  if (type === "json") {
    return JSON.stringify(value);
  }
  if (isList(type)) {
    if (!Array.isArray(value)) {
      throw new DataError(`Input ${id} must be an array of strings`);
    }
    return joinList(id, value);
  }
  const [expected, matches] = SCALARS[type] ?? ANY_PRIMITIVE;
  if (!matches(value)) {
    throw new DataError(`Input ${id} must be ${expected}`);
  }
  return value as Primitive;
}

/**
 * A tool call's arguments as the inputs of a Deploy's launch request, the
 * reverse of `inputSchema`: an array of strings joined as Piper keeps a list,
 * a `json` value as JSON text, a scalar as it is once it matches its type.
 * A null value is left out, so the input's default applies, or the launch
 * refuses it as missing (ADR 0037). Throws DataError
 * when the arguments aren't an object, name an input the Deploy lacks or hold
 * a value that doesn't match its input's type; nothing is coerced.
 */
export function launchInputs(
  deploy: Deploy,
  args: unknown
): Record<string, Primitive> {
  if (args === undefined || args === null) {
    return {};
  }
  if (!isPlainObject(args)) {
    throw new DataError("Tool arguments must be an object");
  }

  const { inputs } = deploySockets(deploy);
  const converted: Record<string, Primitive> = {};
  for (const [id, value] of Object.entries(args as Record<string, unknown>)) {
    const input = inputs.get(id);
    if (!input) {
      throw new DataError(`Deploy ${deploy.slug} has no input ${id}`);
    }
    if (value === undefined || value === null) {
      continue;
    }
    converted[id] = launchValue(id, input.type, value);
  }
  return converted;
}
