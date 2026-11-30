import { DataError } from "core-kit/types/errors";
import { PipelineIOType } from "types/pipeline";
import { JsonSchema } from "./types";

// Pipeline inputs and outputs as MCP tools see them: media are URLs, lists are
// arrays. Piper itself keeps a list as one string joined by "|".

const MEDIA = new Set(["image", "audio", "video", "archive"]);

const SEPARATOR = "|";

/** Whether the type holds a list, kept by Piper joined by "|". */
export function isList(type: PipelineIOType | string): boolean {
  return type?.endsWith("[]") ?? false;
}

/**
 * The JSON Schema of a value of a pipeline input or output type, without its
 * title, limits or default. `json` takes any value, and an unknown type too.
 */
export function typeSchema(type: PipelineIOType | string): JsonSchema {
  if (isList(type)) {
    return { type: "array", items: typeSchema(type.slice(0, -2)) };
  }
  if (MEDIA.has(type)) {
    return { type: "string", format: "uri" };
  }
  switch (type) {
    case "boolean":
      return { type: "boolean" };
    case "integer":
      return { type: "integer" };
    case "float":
      return { type: "number" };
    case "string":
      return { type: "string" };
    default:
      return {};
  }
}

/** A list value as Piper keeps it ("a|b") as an array; "" is empty. */
export function splitList(value: string): string[] {
  return value === "" ? [] : value.split(SEPARATOR);
}

/**
 * An array as Piper keeps a list value. Throws DataError, naming the input,
 * for an item that isn't a string or holds the separator "|".
 */
export function joinList(id: string, values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== "string" || value.includes(SEPARATOR)) {
      throw new DataError(
        `Input ${id} must be an array of strings without "${SEPARATOR}"`
      );
    }
  }
  return values.join(SEPARATOR);
}
