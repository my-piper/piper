import { DataError } from "core-kit/types/errors";
import { Node, NodeInput } from "models/node";
import { Pipeline } from "models/pipeline";
import { NodeInputs } from "types/node";
import { PipelineIOType } from "types/pipeline";
import { Primitive } from "types/primitive";

export function convertInput(value: Primitive, type: PipelineIOType) {
  switch (type) {
    case "boolean":
      return value as boolean;
    case "integer":
    case "float":
      return value as number;
    case "string":
      return value as string;
    case "json":
      return JSON.parse(value as string);
    case "image":
    case "archive":
    case "audio":
    case "video":
      return value as string;
    case "string[]":
    case "image[]":
    case "video[]":
      return (value as string).split("|");
    default:
      throw new Error(`Wrong input type ${type}`);
  }
}

export const convertInputs =
  ({ node, pipeline }: { node?: Node; pipeline?: Pipeline }) =>
  (inputs: { [key: string]: Primitive } | Map<string, Primitive>) => {
    const converted: NodeInputs = {};
    const config = pipeline?.inputs || node?.inputs;
    if (!config) {
      throw new TypeError("Inputs config is not iterable");
    }
    for (const [key, input] of config) {
      const value = inputs instanceof Map ? inputs.get(key) : inputs[key];
      if (value !== undefined && value !== null) {
        try {
          converted[key] = convertInput(value, input.type);
        } catch {
          throw new DataError(`Can't convert input [${key}]`, {
            input: key,
            value,
            type: input.type,
          });
        }
      }
    }
    return converted;
  };

export type InputsReadiness = {
  required: string[];
  filled: string[];
  ready: boolean;
};

export function checkInputs(
  inputs: { [key: string]: Primitive },
  config: Map<string, NodeInput>
): InputsReadiness {
  const required = [],
    filled = [];
  for (const [key, input] of config) {
    const value = inputs[key];
    if (input.required) {
      required.push(key);
      if (value !== undefined && value !== null) {
        filled.push(key);
      }
    }
  }
  return {
    filled,
    required,
    ready: filled.length >= required.length,
  };
}
