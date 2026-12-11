import { Pipe, PipeTransform } from "@angular/core";
import { InputFlow } from "src/models/input-flow";
import { Node } from "src/models/node";
import { NodeFlow } from "src/models/node-flow";
import { Pipeline } from "src/models/pipeline";
import { inputOffset, outputOffset } from "src/utils/node-layout";

// The models are edited in place, so a pure pipe over them runs again only
// when its last argument changes: pass a count of the changes, such as the
// canvas's `changes()` or `ProjectManager.edits()`.

/**
 * The socket centre of a node input from the node's top edge (nodeLayout),
 * for the canvas's wire ends. `_changes` also counts a drag that changes the
 * layout in place, such as a widget's rows (#670).
 */
@Pipe({ name: "inputOffset" })
export class InputOffsetPipe implements PipeTransform {
  transform(node: Node, name: string, _changes: number): number {
    return inputOffset(node, name);
  }
}

type Flow = InputFlow | NodeFlow;

/** The Flows into a node input: from Pipeline Inputs and from other nodes. */
@Pipe({ name: "inputFlows" })
export class InputFlowsPipe implements PipeTransform {
  transform(
    pipeline: Pipeline,
    node: string,
    input: string,
    _changes: number,
  ): Flow[] {
    const flows: Flow[] = [];
    for (const [, i] of pipeline.inputs) {
      for (const [, flow] of i.flows) {
        if (flow.to === node && flow.input === input) {
          flows.push(flow);
        }
      }
    }
    for (const [, flow] of pipeline.flows) {
      if (flow.to === node && flow.input === input) {
        flows.push(flow);
      }
    }
    return flows;
  }
}

/**
 * The socket centre of a node output from the node's top edge (outputOffset),
 * for the canvas's wire starts.
 */
@Pipe({ name: "outputOffset" })
export class OutputOffsetPipe implements PipeTransform {
  transform(node: Node, name: string, _changes: number): number {
    return outputOffset(node, name);
  }
}
