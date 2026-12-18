import { Pipeline } from "models/pipeline";
import { PipelineIOType } from "types/pipeline";
import { Primitive } from "types/primitive";
import { fromRedisValue, toRedisValue } from "utils/redis";

/**
 * A pipeline input's default belongs to the pipeline, which is stored once
 * per content (ADR 0027): a Launch and its archived Nodes refer to it instead
 * of copying it (#950).
 */

// the types whose shown data is made from the value alone; a file default is
// downloaded and copied for the Launch, so it stays stored with it
const FROM_VALUE: ReadonlySet<PipelineIOType> = new Set<PipelineIOType>([
  "boolean",
  "integer",
  "float",
  "string",
  "string[]",
  "json",
]);

/** Whether a Launch stores an input given by its default as a reference. */
export function refersToDefault(type: PipelineIOType): boolean {
  return FROM_VALUE.has(type);
}

// the default as a Node input of `type` holds it in the live state
const encoded = (type: string, value: Primitive) => toRedisValue(type, value);

// the pipeline inputs whose default Flows into each Node input, by Node input
function defaultsInto(
  pipeline: Pipeline,
  node: string
): Map<string, { id: string; value: Primitive }[]> {
  const into = new Map<string, { id: string; value: Primitive }[]>();
  for (const [id, input] of pipeline.inputs ?? new Map()) {
    if (input.default === undefined || input.default === null) {
      continue;
    }
    for (const [, flow] of input.flows ?? new Map()) {
      if (flow.to === node) {
        into.set(flow.input, [
          ...(into.get(flow.input) ?? []),
          { id, value: input.default },
        ]);
      }
    }
  }
  return into;
}

/**
 * Splits a Node's live inputs for its archive: a value equal to the default
 * of a pipeline input that Flows into it is left out and named by that input
 * in `inputDefaults`. An equal value reads back the same, wherever it came
 * from.
 */
export function splitNodeInputDefaults(
  pipeline: Pipeline,
  node: string,
  inputs: { [key: string]: Primitive }
): {
  inputs: { [key: string]: Primitive };
  inputDefaults: { [key: string]: string };
} {
  const definitions = pipeline.nodes.get(node)?.inputs ?? new Map();
  const into = defaultsInto(pipeline, node);
  const kept: { [key: string]: Primitive } = {};
  const inputDefaults: { [key: string]: string } = {};
  for (const [key, value] of Object.entries(inputs)) {
    const type = definitions.get(key)?.type;
    const source = type
      ? (into.get(key) ?? []).find(
          (candidate) => encoded(type, candidate.value) === encoded(type, value)
        )
      : undefined;
    if (source) {
      inputDefaults[key] = source.id;
    } else {
      kept[key] = value;
    }
  }
  return { inputs: kept, inputDefaults };
}

/**
 * An archived Node's inputs with the defaults it refers to (`inputDefaults`)
 * read back from the pipeline, as the live state held them. A reference to
 * an input the pipeline lacks is left out.
 */
export function joinNodeInputDefaults(
  pipeline: Pipeline,
  node: string,
  inputs: { [key: string]: Primitive },
  inputDefaults: { [key: string]: string }
): { [key: string]: Primitive } {
  const definitions = pipeline.nodes.get(node)?.inputs ?? new Map();
  const joined = { ...inputs };
  for (const [key, id] of Object.entries(inputDefaults)) {
    const type = definitions.get(key)?.type;
    const value = pipeline.inputs?.get(id)?.default;
    if (type && value !== undefined && value !== null) {
      joined[key] = fromRedisValue(type, encoded(type, value));
    }
  }
  return joined;
}
