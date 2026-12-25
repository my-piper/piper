import { Observable, Subject } from "rxjs";
import { Arrange } from "src/models/arrange";
import { InputFlow } from "src/models/input-flow";
import { LaunchRequest, NodeToLaunch } from "src/models/launch-request";
import { Node, NodeInput, NodeOutput } from "src/models/node";
import { FlowTransformer, NodeFlow } from "src/models/node-flow";
import { OutputFlow } from "src/models/output-flow";
import { Pipeline, PipelineInput, PipelineOutput } from "src/models/pipeline";
import { Point } from "src/types/point";
import { CanvasClip } from "src/utils/canvas-clipboard";
import { toInstance } from "src/utils/models";
import { sid } from "src/utils/string";

/** Where a Flow starts: a Node output or a pipeline input. */
export type FlowSource = { node: string; output: string } | { input: string };

/** Where a Flow ends: a Node input. */
export type FlowTarget = { node: string; input: string };

/** Which Flows map a Flow key belongs to: a Pipeline Input's, a Pipeline
 * Output's, or (without one) the Pipeline's Flows between Nodes. */
export type FlowOwner = { input: string } | { output: string };

/**
 * Edits the structure of a Pipeline: its Nodes, its Inputs and Outputs and
 * the Flows between them. Every edit keeps the Pipeline consistent (a Flow
 * lives only while both its ends exist, a Pipeline Input or Output only while
 * it has Flows, the first Node becomes the Start Node, ids and keys are
 * unique) and ends with one `changed` emission, which the owner turns into a
 * save.
 *
 * Layout (positions, groups, zoom) and launch values stay with the screens:
 * they have no rules to keep. Launch values go only with what they belong to.
 */
export class PipelineEditor {
  private readonly changes = new Subject<void>();

  /** Emits once after every edit that changed the Pipeline. */
  readonly changed: Observable<void> = this.changes.asObservable();

  constructor(
    private readonly pipeline: Pipeline,
    private readonly launchRequest: LaunchRequest | null = null,
  ) {}

  /**
   * Adds a Node under `id`, or under a new id made from its `_id`, placed at
   * `at` when given. The first Node of a Pipeline becomes its Start Node.
   * Returns the Node's id.
   */
  addNode(node: Node, { at, id }: { at?: Point; id?: string } = {}): string {
    const key = id ?? nodeId(node);
    if (at) {
      node.arrange = Object.assign(node.arrange ?? new Arrange(), {
        x: at.x,
        y: at.y,
      });
    }
    this.pipeline.nodes.set(key, node);
    this.markStart(key);
    this.changes.next();
    return key;
  }

  /**
   * Puts `node` in place of the Node `id`, where that Node stood, and drops
   * the Flows and launch values of the sockets `node` no longer has. The
   * Node may be the same object, changed in place. False for an unknown id.
   */
  replaceNode(id: string, node: Node): boolean {
    const current = this.pipeline.nodes.get(id);
    if (!current) {
      return false;
    }
    if (current !== node && current.arrange) {
      node.arrange = Object.assign(node.arrange ?? new Arrange(), {
        x: current.arrange.x,
        y: current.arrange.y,
      });
    }
    this.pipeline.nodes.set(id, node);
    dropDangling(this.pipeline, this.launchRequest);
    this.changes.next();
    return true;
  }

  /**
   * Removes a Node with every Flow into or out of it, its Start Node mark
   * and its launch values. Flows can't wait for `ProjectManager`'s sanitation:
   * the canvas reads each Flow end's Node from its `nodes` map and throws for
   * unknown Nodes.
   */
  removeNode(id: string) {
    this.pipeline.nodes.delete(id);
    dropDangling(this.pipeline, this.launchRequest);
    this.changes.next();
  }

  /**
   * Input types a Flow from `source` can end at, or null for an unknown
   * source. A JSON output feeds scalars through a transformer, a single image
   * and an image list feed each other; a pipeline input matches exactly.
   */
  accepts(source: FlowSource): string[] | null {
    const type =
      "output" in source
        ? this.pipeline.nodes.get(source.node)?.outputs.get(source.output)?.type
        : this.pipeline.inputs?.get(source.input)?.type;
    if (!type) {
      return null;
    }
    return "output" in source ? acceptedInputTypes(type) : [type];
  }

  /**
   * Connects `source` to `target` when their types fit, with the transformer
   * the types call for. A given `transformer` of that kind keeps its settings
   * (a JSON path, an array index). Returns the new Flow's key, or null when
   * an end is unknown or the types don't fit.
   */
  connect(
    source: FlowSource,
    target: FlowTarget,
    transformer?: FlowTransformer,
  ): string | null {
    const input = this.pipeline.nodes
      .get(target.node)
      ?.inputs.get(target.input);
    if (!input) {
      return null;
    }

    if (!("output" in source)) {
      const from = this.pipeline.inputs?.get(source.input);
      if (!from || from.type !== input.type) {
        return null;
      }
      const key = this.addInputFlow(source.input, target);
      this.changes.next();
      return key;
    }

    const output = this.pipeline.nodes
      .get(source.node)
      ?.outputs.get(source.output);
    const typed = output ? flowTransformer(output, input) : false;
    if (typed === false) {
      return null;
    }

    const flow = toInstance(
      {
        from: source.node,
        output: source.output,
        to: target.node,
        input: target.input,
      },
      NodeFlow,
    );
    if (typed) {
      flow.transformer =
        transformer?.type === typed.type
          ? toInstance({ ...typed, ...transformer }, FlowTransformer)
          : typed;
    }
    const key = flowKey(flow);
    this.pipeline.flows ??= new Map();
    this.pipeline.flows.set(key, flow);
    this.changes.next();
    return key;
  }

  /**
   * Adds a copy of `clip` with new Node ids and Flow keys, its top-left Node
   * corner at `at`, or 40px off the originals without a point. The copies
   * keep their input values; the first becomes the Start Node of an empty
   * Pipeline. Returns the new ids.
   */
  paste(clip: CanvasClip, at: Point | null = null): string[] {
    const nodes = clip.nodes.map(
      ([id, plain]) => [id, toInstance(plain, Node)] as const,
    );
    if (nodes.length <= 0) {
      return [];
    }
    const left = Math.min(...nodes.map(([, n]) => n.arrange?.x ?? 0));
    const top = Math.min(...nodes.map(([, n]) => n.arrange?.y ?? 0));
    const corner = at ?? { x: left + 40, y: top + 40 };

    const ids = new Map<string, string>();
    for (const [id, node] of nodes) {
      const copy = nodeId(node);
      ids.set(id, copy);
      node.arrange = Object.assign(node.arrange ?? new Arrange(), {
        x: corner.x + (node.arrange?.x ?? 0) - left,
        y: corner.y + (node.arrange?.y ?? 0) - top,
      });
      this.pipeline.nodes.set(copy, node);
    }

    this.pipeline.flows ??= new Map();
    for (const plain of clip.flows) {
      const flow = toInstance(plain, NodeFlow);
      flow.from = ids.get(flow.from);
      flow.to = ids.get(flow.to);
      if (flow.from && flow.to) {
        this.pipeline.flows.set(flowKey(flow), flow);
      }
    }

    if (this.launchRequest) {
      this.launchRequest.nodes ??= new Map();
      for (const [id, plain] of clip.inputs) {
        const copy = ids.get(id);
        if (copy) {
          const { inputs } = toInstance(plain, NodeToLaunch);
          this.launchRequest.nodes.set(copy, new NodeToLaunch({ inputs }));
        }
      }
    }

    const pasted = [...ids.values()];
    this.markStart(pasted[0]);
    this.changes.next();
    return pasted;
  }

  /**
   * Removes a Flow by its key: one between Nodes, or one of the Pipeline
   * Input or Output `owner`. An Input or Output left without Flows goes too,
   * an Input with its launch value. False when there is no such Flow.
   */
  removeFlow(key: string, owner?: FlowOwner): boolean {
    const flows = !owner
      ? this.pipeline.flows
      : "input" in owner
        ? this.pipeline.inputs?.get(owner.input)?.flows
        : this.pipeline.outputs?.get(owner.output)?.flows;
    if (!flows?.delete(key)) {
      return false;
    }
    dropDangling(this.pipeline, this.launchRequest);
    this.changes.next();
    return true;
  }

  /**
   * Hides a Node input from its card, with the Flows into it: a Flow only
   * attaches to an input on the card. A Pipeline Input left without Flows
   * goes too, with its launch value.
   */
  hideInput({ node, input }: FlowTarget): boolean {
    const target = this.pipeline.nodes.get(node)?.inputs.get(input);
    if (!target) {
      return false;
    }
    delete target.featured;
    const into = (flow: { to: string; input: string }) =>
      flow.to === node && flow.input === input;
    for (const [key, flow] of this.pipeline.flows ?? []) {
      if (into(flow)) {
        this.pipeline.flows.delete(key);
      }
    }
    for (const [, pipelineInput] of this.pipeline.inputs ?? []) {
      for (const [key, flow] of pipelineInput.flows ?? []) {
        if (into(flow)) {
          pipelineInput.flows.delete(key);
        }
      }
    }
    dropDangling(this.pipeline, this.launchRequest);
    this.changes.next();
    return true;
  }

  /** Removes a Pipeline Input with its Flows and launch value. */
  removeInput(id: string): boolean {
    if (!this.pipeline.inputs?.delete(id)) {
      return false;
    }
    this.launchRequest?.inputs?.delete(id);
    this.changes.next();
    return true;
  }

  /** Sets whether callers of the Deploy must send a Pipeline Input. */
  setInputRequired(id: string, required: boolean): boolean {
    const input = this.pipeline.inputs?.get(id);
    if (!input) {
      return false;
    }
    input.required = required;
    this.changes.next();
    return true;
  }

  /**
   * Makes a Pipeline Output the Launch Thumbnail, in place of any other, or
   * stops it being one (#1133).
   */
  setLaunchThumbnail(id: string, on: boolean): boolean {
    const output = this.pipeline.outputs?.get(id);
    if (!output) {
      return false;
    }
    if (on) {
      for (const other of this.pipeline.outputs.values()) {
        delete other.launchThumbnail;
      }
      output.launchThumbnail = true;
    } else {
      delete output.launchThumbnail;
    }
    this.changes.next();
    return true;
  }

  /** Removes a Pipeline Output with its Flows. */
  removeOutput(id: string): boolean {
    if (!this.pipeline.outputs?.delete(id)) {
      return false;
    }
    this.changes.next();
    return true;
  }

  /**
   * Takes a Node input out to a new Pipeline Input that copies its settings
   * and feeds it, placed at `at`. The Input takes the Node input's key, made
   * unique. Flows already into the Node input stay. Returns the Input's id,
   * or null for an unknown Node input.
   */
  takeOutInput(target: FlowTarget, at: Point): string | null {
    const from = this.pipeline.nodes.get(target.node)?.inputs.get(target.input);
    if (!from) {
      return null;
    }
    const {
      title,
      description,
      type,
      icon,
      required,
      multiline,
      min,
      max,
      step,
      placeholder,
      freeform,
    } = from;

    this.pipeline.inputs ??= new Map();
    const id = freeKey(this.pipeline.inputs, target.input);
    this.pipeline.inputs.set(
      id,
      new PipelineInput({
        title,
        description,
        type,
        icon,
        required,
        multiline,
        min,
        max,
        step,
        placeholder,
        default: from.default,
        enum: from.enum,
        freeform,
        flows: new Map(),
        arrange: new Arrange({ x: at.x, y: at.y }),
      }),
    );
    this.addInputFlow(id, target);
    this.changes.next();
    return id;
  }

  /**
   * Takes a Node output out to a new Pipeline Output of its type that it
   * feeds, placed at `at`. The Output takes the Node output's key, made
   * unique. Returns the Output's id, or null for an unknown Node output.
   */
  takeOutOutput(
    source: { node: string; output: string },
    at: Point,
  ): string | null {
    const from = this.pipeline.nodes
      .get(source.node)
      ?.outputs.get(source.output);
    if (!from) {
      return null;
    }

    this.pipeline.outputs ??= new Map();
    const id = freeKey(this.pipeline.outputs, source.output);
    const flows = new Map<string, OutputFlow>();
    flows.set(
      `from_${source.node}_${source.output}_${sid(5)}`,
      new OutputFlow({ from: source.node, output: source.output }),
    );
    this.pipeline.outputs.set(
      id,
      new PipelineOutput({
        title: from.title,
        type: from.type,
        flows,
        arrange: new Arrange({ x: at.x, y: at.y }),
      }),
    );
    this.changes.next();
    return id;
  }

  /** Adds a Flow from the Pipeline Input `id` to `target`; no emission. */
  private addInputFlow(id: string, target: FlowTarget): string {
    const key = `to_${target.node}_${target.input}_${sid(5)}`;
    const input = this.pipeline.inputs.get(id);
    input.flows ??= new Map();
    input.flows.set(
      key,
      new InputFlow({ to: target.node, input: target.input }),
    );
    return key;
  }

  /** The first Node of a Pipeline becomes its Start Node. */
  private markStart(id: string) {
    const { start } = this.pipeline;
    if (start.nodes.length <= 0) {
      start.nodes.push(id);
    }
  }
}

/**
 * Drops everything that points at a missing Node or socket: Flows whose end
 * is gone, Start Node marks, Pipeline Inputs and Outputs left without Flows
 * (an Input with its launch value) and launch values of missing Nodes and
 * sockets. An input a Flow ends at becomes featured, so a pasted or imported
 * Pipeline that never set `featured` keeps its Flows; hiding an input drops
 * its Flows explicitly (`PipelineEditor.hideInput`). `ProjectManager` runs it
 * before its other sanitation.
 */
export function dropDangling(
  pipeline: Pipeline,
  launchRequest: LaunchRequest | null,
) {
  const { nodes, flows, inputs, outputs, start } = pipeline;
  const target = (to: string, input: string) => {
    const socket = nodes.get(to)?.inputs.get(input);
    if (socket && !socket.featured) {
      socket.featured = true;
    }
    return !!socket;
  };
  const source = (from: string, output: string) =>
    !!nodes.get(from)?.outputs.has(output);

  for (const [id, flow] of flows ?? []) {
    if (!source(flow.from, flow.output) || !target(flow.to, flow.input)) {
      flows.delete(id);
    }
  }
  for (const [, input] of inputs ?? []) {
    for (const [id, flow] of input.flows ?? []) {
      if (!target(flow.to, flow.input)) {
        input.flows.delete(id);
      }
    }
  }
  for (const [, output] of outputs ?? []) {
    for (const [id, flow] of output.flows ?? []) {
      if (!source(flow.from, flow.output)) {
        output.flows.delete(id);
      }
    }
  }
  start.nodes = start.nodes.filter((id) => nodes.has(id));

  // A Pipeline Input or Output lives only while it has Flows.
  for (const [id, input] of inputs ?? []) {
    if (!input.flows?.size) {
      inputs.delete(id);
      launchRequest?.inputs?.delete(id);
    }
  }
  for (const [id, output] of outputs ?? []) {
    if (!output.flows?.size) {
      outputs.delete(id);
    }
  }

  for (const [id, values] of launchRequest?.nodes ?? []) {
    const node = nodes.get(id);
    if (!node) {
      launchRequest.nodes.delete(id);
      continue;
    }
    for (const key of [...(values.inputs?.keys() ?? [])]) {
      if (!node.inputs.has(key)) {
        values.inputs.delete(key);
      }
    }
    for (const key of [...(values.outputs?.keys() ?? [])]) {
      if (!node.outputs.has(key)) {
        values.outputs.delete(key);
      }
    }
  }
}

function acceptedInputTypes(type: string): string[] {
  switch (type) {
    case "json":
      return ["json", "string", "integer", "float", "boolean"];
    case "image":
    case "image[]":
      return ["image", "image[]"];
    default:
      return [type];
  }
}

/**
 * The transformer a Flow from `output` to `input` needs, null for none, or
 * false when the types don't fit. JSON ports connect only with the same
 * schema.
 */
function flowTransformer(
  output: NodeOutput,
  input: NodeInput,
): FlowTransformer | null | false {
  if (!acceptedInputTypes(output.type).includes(input.type)) {
    return false;
  }
  switch (output.type) {
    case "json":
      if (input.type === "json") {
        return output.schema === input.schema?.id ? null : false;
      }
      return toInstance({ type: "json" }, FlowTransformer);
    case "image":
    case "image[]":
      return output.type !== input.type
        ? toInstance({ type: "array", index: 0 }, FlowTransformer)
        : null;
    default:
      return null;
  }
}

/** `key`, or `key` with a short suffix when `map` already has it. */
function freeKey(map: Map<string, unknown>, key: string): string {
  return map.has(key) ? `${key}_${sid(2)}` : key;
}

function nodeId(node: Node): string {
  return `${node._id || "imported"}_${sid()}`;
}

function flowKey({ from, to }: NodeFlow): string {
  return `${from}_to_${to}_${sid(5)}`;
}
