import { Deploy } from "models/deploy";
import { NodeInput } from "models/node";
import { Primitive } from "types/primitive";
import { deployInputs } from "./deploy-inputs";
import { isList, splitList, typeSchema } from "./io-types";
import { JsonSchema, ObjectSchema } from "./types";

const NUMBERS = new Set(["integer", "float"]);

// a default as the tool takes the value: a list as an array, json parsed; a
// json default that doesn't parse would fail the launch too, so it is left out
function defaultValue({ type, default: value }: NodeInput): unknown {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (isList(type) && typeof value === "string") {
    return splitList(value);
  }
  if (type === "json" && typeof value === "string") {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return undefined;
    }
  }
  return value;
}

function inputSchemaOf(input: NodeInput): JsonSchema {
  const { type, title, description, min, max, freeform } = input;
  const choices = input.enum as Primitive[] | undefined;
  const value = defaultValue(input);
  return {
    ...typeSchema(type),
    ...(title && { title }),
    ...(description && { description }),
    ...(NUMBERS.has(type) && typeof min === "number" && { minimum: min }),
    ...(NUMBERS.has(type) && typeof max === "number" && { maximum: max }),
    ...(type === "string" &&
      !freeform &&
      Array.isArray(choices) &&
      choices.length > 0 && { enum: choices }),
    ...(value !== undefined && { default: value }),
  };
}

/**
 * The `inputSchema` of a Deploy's tool: one property per pipeline input, in
 * the inputs' order, typed as `typeSchema` maps them, with their title,
 * description, `min`/`max` (numbers), `enum` (strings unless `freeform`) and
 * default. A required input is required unless it has a usable default,
 * which the launch fills.
 */
export function inputSchema(deploy: Deploy): ObjectSchema {
  const inputs = deployInputs(deploy);
  const required = inputs
    .filter(([, input]) => input.required && defaultValue(input) === undefined)
    .map(([id]) => id);
  return {
    type: "object",
    properties: Object.fromEntries(
      inputs.map(([id, input]) => [id, inputSchemaOf(input)])
    ),
    ...(required.length > 0 && { required }),
  };
}
