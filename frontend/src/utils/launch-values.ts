import get from "lodash/get";
import { LaunchRequest, NodeToLaunch } from "src/models/launch-request";
import { NodeInput, NodeOutput } from "src/models/node";
import { NodeFlow } from "src/models/node-flow";
import { Pipeline } from "src/models/pipeline";
import { Primitive } from "src/types/primitive";
import { dropDangling } from "src/utils/pipeline-editor";

/** A value as an editor hands it over: `null` or `undefined` means "none". */
export type InputValue = Primitive | null | undefined;

/**
 * The value an input has: the Launch Request's value, else the default.
 * A stored `0`, `false` or `""` is a value and wins over the default;
 * only a missing (or `null`) one falls back.
 */
export function effectiveValue(
  stored: InputValue,
  fallback: InputValue,
): Primitive | undefined {
  return stored ?? fallback ?? undefined;
}

/**
 * The value an editor's `value` stores for an input of `type` with default
 * `fallback`, or undefined when nothing is stored and the default applies.
 *
 * The rule, for every screen that writes a Launch Request value:
 * - `undefined` or `null` stores nothing;
 * - a number that is not a number (an emptied field, NaN) stores nothing,
 *   but `0` is a value;
 * - a boolean is stored as `true`/`false`;
 * - `""` stores nothing unless the default is a non-empty value: then it is
 *   an override, which a Launch uses as given (the backend substitutes the
 *   default only for a missing value);
 * - a value equal to the default stores nothing, so resetting an input to
 *   its default drops the override.
 */
export function storedValue(
  type: string,
  value: InputValue,
  fallback: InputValue,
): Primitive | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  let typed: Primitive = value;
  switch (type) {
    case "boolean":
      typed = !!value;
      break;
    case "integer":
    case "float":
      if (value === "" || (typeof value === "number" && Number.isNaN(value))) {
        return undefined;
      }
      break;
  }
  if (typed === "" && (fallback === undefined || fallback === null)) {
    return undefined;
  }
  return typed === fallback ? undefined : typed;
}

/**
 * Writes `value` for `key` into a Launch Request map by the drop rule
 * (`storedValue`) of `input`: stores it, or deletes the key so the default
 * applies.
 */
export function writeValue(
  values: Map<string, Primitive>,
  key: string,
  input: { type: string; default?: Primitive },
  value: InputValue,
) {
  const kept = storedValue(input.type, value, input.default);
  if (kept === undefined) {
    values.delete(key);
  } else {
    values.set(key, kept);
  }
}

/**
 * The value a Flow carries from an upstream output `value` into its
 * downstream input, through the Flow's transformer: a JSON path picks a field
 * and coerces it to the input's type, an image list index picks one image.
 * Undefined when the Flow carries nothing (no such path, malformed JSON,
 * a field the input's type can't take); `null` for an empty image list.
 */
export function flowValue(
  flow: NodeFlow,
  output: NodeOutput,
  input: NodeInput,
  value: Primitive,
): Primitive | null | undefined {
  switch (flow.transformer?.type) {
    case "json": {
      const { path } = flow.transformer;
      if (!path) {
        return undefined;
      }
      let json: object;
      try {
        json = JSON.parse(value as string) as object;
      } catch {
        return undefined;
      }
      return coerce(get(json, path) as unknown, input.type);
    }
    case "array": {
      if (output.type !== "image[]" || input.type !== "image") {
        return undefined;
      }
      const images = (value as string).split("|");
      const { index } = flow.transformer;
      return images[Math.min(images.length - 1, index)] || null;
    }
    default:
      return value;
  }
}

function coerce(field: unknown, type: string): Primitive | undefined {
  if (field === undefined) {
    return undefined;
  }
  switch (type) {
    case "boolean":
      return Boolean(field);
    case "integer":
      return typeof field === "number"
        ? field
        : typeof field === "string"
          ? parseInt(field)
          : undefined;
    case "float":
      return typeof field === "number"
        ? field
        : typeof field === "string"
          ? parseFloat(field)
          : undefined;
    case "string":
      return typeof field === "string"
        ? field
        : typeof field === "number"
          ? field.toString()
          : undefined;
    case "json":
      return typeof field === "object" ? JSON.stringify(field) : undefined;
    default:
      return undefined;
  }
}

/**
 * Reads and writes the values of a Launch Request against its Pipeline: the
 * values set for Node inputs and Pipeline Inputs, and the outputs cached for
 * Nodes. Every screen that shows or edits such a value goes through it, so
 * they share one rule for what a value is (`effectiveValue`) and when a
 * stored one is dropped (`storedValue`).
 *
 * The owner marks the Project dirty after a write; `ProjectManager` saves it.
 */
export class LaunchValues {
  constructor(
    private readonly pipeline: Pipeline,
    private readonly launchRequest: LaunchRequest,
  ) {}

  /** The Launch Request's entry for Node `id`, created when missing. */
  node(id: string): NodeToLaunch {
    this.launchRequest.nodes ??= new Map();
    let node = this.launchRequest.nodes.get(id);
    if (!node) {
      node = new NodeToLaunch();
      this.launchRequest.nodes.set(id, node);
    }
    return node;
  }

  /** The value input `key` of Node `node` has. */
  nodeInput(node: string, key: string): Primitive | undefined {
    return effectiveValue(
      this.launchRequest.nodes?.get(node)?.inputs?.get(key),
      this.pipeline.nodes.get(node)?.inputs.get(key)?.default,
    );
  }

  /** The value of every input of Node `node`, by input key. */
  nodeInputs(node: string): Map<string, Primitive | undefined> {
    const values = new Map<string, Primitive | undefined>();
    for (const [key] of this.pipeline.nodes.get(node)?.inputs ?? []) {
      values.set(key, this.nodeInput(node, key));
    }
    return values;
  }

  /** Sets input `key` of Node `node` to `value` by the drop rule. */
  setNodeInput(node: string, key: string, value: InputValue) {
    this.setNodeInputs(node, new Map([[key, value]]));
  }

  /**
   * Sets each input of Node `node` in `values` by the drop rule; inputs not
   * in `values` keep theirs, unknown inputs are ignored. The entry gets a new
   * inputs map, so views bound to it read it again.
   */
  setNodeInputs(node: string, values: Map<string, InputValue>) {
    const inputs = this.pipeline.nodes.get(node)?.inputs;
    if (!inputs) {
      return;
    }
    const entry = this.node(node);
    const stored = new Map(entry.inputs ?? []);
    for (const [key, value] of values) {
      const input = inputs.get(key);
      if (input) {
        writeValue(stored, key, input, value);
      }
    }
    entry.inputs = stored;
  }

  /** Drops every input value of Node `node`, so its defaults apply. */
  resetNodeInputs(node: string) {
    const entry = this.launchRequest.nodes?.get(node);
    if (entry?.inputs) {
      entry.inputs = new Map();
    }
  }

  /**
   * Caches `value` as output `key` of Node `node` and carries it along the
   * Node's Flows into the downstream inputs.
   */
  setNodeOutput(node: string, key: string, value: Primitive) {
    const entry = this.node(node);
    entry.outputs = new Map(entry.outputs ?? []).set(key, value);
    this.propagate(node);
  }

  /**
   * Replaces the cached outputs of Node `node`, e.g. with those of its last
   * run, and carries them along the Node's Flows.
   */
  setNodeOutputs(node: string, outputs: Map<string, Primitive>) {
    this.node(node).outputs = new Map(outputs);
    this.propagate(node);
  }

  /** The value Pipeline Input `key` has. */
  pipelineInput(key: string): Primitive | undefined {
    return effectiveValue(
      this.launchRequest.inputs?.get(key),
      this.pipeline.inputs?.get(key)?.default,
    );
  }

  /** Sets Pipeline Input `key` to `value` by the drop rule. */
  setPipelineInput(key: string, value: InputValue) {
    const input = this.pipeline.inputs?.get(key);
    if (!input) {
      return;
    }
    this.launchRequest.inputs ??= new Map();
    writeValue(this.launchRequest.inputs, key, input, value);
  }

  /**
   * Copies each cached upstream output into the input its Flow feeds,
   * through the Flow's transformer; only the Flows out of `from` when given.
   * A Flow's value is stored as it comes, even empty: it stands for what the
   * upstream Node produced, not for an edit.
   */
  propagate(from?: string) {
    for (const [, flow] of this.pipeline.flows ?? []) {
      if (from !== undefined && flow.from !== from) {
        continue;
      }
      const value = this.launchRequest.nodes
        ?.get(flow.from)
        ?.outputs?.get(flow.output);
      const output = this.pipeline.nodes
        .get(flow.from)
        ?.outputs.get(flow.output);
      const input = this.pipeline.nodes.get(flow.to)?.inputs.get(flow.input);
      if (value === undefined || !output || !input) {
        continue;
      }
      const carried = flowValue(flow, output, input, value);
      if (carried === undefined) {
        continue;
      }
      const entry = this.node(flow.to);
      entry.inputs ??= new Map();
      entry.inputs.set(flow.input, carried);
    }
  }

  /**
   * The pass `ProjectManager` runs before each update, for what the screens
   * leave behind: drops Flows, Start Node marks and values of unknown Nodes
   * and sockets (`dropDangling`), Pipeline Inputs and Outputs left without
   * Flows (an input with its value), applies the drop rule to every stored
   * Node input value, drops entries of Nodes left without values, then
   * carries the cached outputs along the Flows.
   */
  sanitize() {
    const { pipeline, launchRequest } = this;

    dropDangling(pipeline, launchRequest);

    for (const [key, input] of pipeline.inputs ?? []) {
      if (input.flows.size === 0) {
        pipeline.inputs.delete(key);
        launchRequest.inputs?.delete(key);
      }
    }
    for (const [key, output] of pipeline.outputs ?? []) {
      if (output.flows.size === 0) {
        pipeline.outputs.delete(key);
      }
    }

    for (const [id, entry] of launchRequest.nodes ?? []) {
      const inputs = pipeline.nodes.get(id)?.inputs;
      for (const [key, value] of [...(entry.inputs ?? [])]) {
        const input = inputs?.get(key);
        if (
          !input ||
          storedValue(input.type, value, input.default) === undefined
        ) {
          entry.inputs.delete(key);
        }
      }
    }

    for (const [id, entry] of launchRequest.nodes ?? []) {
      if (!entry.inputs?.size && !entry.outputs?.size) {
        launchRequest.nodes.delete(id);
      }
    }

    this.propagate();
  }
}
