import { PipelineIOType } from "types/pipeline";
import { isList, splitList } from "./io-types";
import { ToolResult } from "./types";

/** The type of each pipeline output, as a Deploy's or a Launch's has them. */
export type OutputTypes = Map<string, { type: PipelineIOType }>;

/** Pipeline output values as `stateOf` reads them: json already parsed. */
export type OutputValues = Map<string, unknown> | Record<string, unknown>;

/**
 * The structured content of a Deploy tool result: the launch, its status and,
 * once it finished, its outputs. `get_launch` answers the same envelope.
 */
export type LaunchEnvelope = {
  launchId: string;
  status: string;
  outputs?: Record<string, unknown>;
};

/**
 * Pipeline outputs as the `outputs` schema of `outputSchema` describes them:
 * a list as an array, media as URLs. Outputs without a value and values of
 * undeclared outputs are left out.
 */
export function launchOutputs(
  types: OutputTypes,
  values: OutputValues
): Record<string, unknown> {
  const entries =
    values instanceof Map ? [...values] : Object.entries(values ?? {});
  const outputs: Record<string, unknown> = {};
  for (const [id, value] of entries) {
    const output = types.get(id);
    if (!output || value === undefined || value === null) {
      continue;
    }
    outputs[id] =
      isList(output.type) && typeof value === "string"
        ? splitList(value)
        : value;
  }
  return outputs;
}

/** A launch envelope as structured content plus the same as JSON text. */
export function launchResult(envelope: LaunchEnvelope): ToolResult {
  const content = { ...envelope } as Record<string, unknown>;
  return {
    structuredContent: content,
    content: [{ type: "text", text: JSON.stringify(content) }],
  };
}

/** The result of a finished launch: the envelope with its outputs. */
export function finishedResult(
  launchId: string,
  types: OutputTypes,
  values: OutputValues
): ToolResult {
  return launchResult({
    launchId,
    status: "finished",
    outputs: launchOutputs(types, values),
  });
}

/**
 * The result of a launch that is still running when the call stops waiting:
 * the agent follows it with `get_launch`.
 */
export function runningResult(launchId: string): ToolResult {
  return launchResult({ launchId, status: "running" });
}

/** An error result: the agent sees the message and can react to it. */
export function errorResult(message: string): ToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

/**
 * The result of a failed launch as plain text: `Launch <id> failed:` and the
 * pipeline's errors, a fatal one first. It names the launch so the agent can
 * read its logs.
 */
export function failedResult(launchId: string, errors: string[]): ToolResult {
  return errorResult(
    errors?.length > 0
      ? `Launch ${launchId} failed: ${errors.join("\n")}`
      : `Launch ${launchId} failed`
  );
}

/** The result of an interrupted launch as plain text, naming the launch. */
export function interruptedResult(launchId: string): ToolResult {
  return errorResult(`Launch ${launchId} was interrupted`);
}
