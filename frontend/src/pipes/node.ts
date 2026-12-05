import { DestroyRef, Pipe, PipeTransform } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { BehaviorSubject } from "rxjs";
import { InputFlow } from "src/models/input-flow";
import { Node } from "src/models/node";
import { NodeFlow } from "src/models/node-flow";
import { Pipeline } from "src/models/pipeline";
import { ProjectManager } from "src/services/project.manager";
import { inputOffset, outputOffset } from "src/utils/node-layout";

/**
 * The socket centre of a node input from the node's top edge (nodeLayout),
 * kept current as the project changes, for the canvas's wire ends. `_changes`
 * (the canvas's count of edits and moves) runs it again during a drag that
 * changes the layout in place, such as a widget's rows (#670).
 */
@Pipe({ name: "inputOffset" })
export class InputOffsetPipe implements PipeTransform {
  value: BehaviorSubject<number> | null = null;

  constructor(
    private projectManager: ProjectManager,
    private destroyRef: DestroyRef,
  ) {}

  transform(
    node: Node,
    name: string,
    _changes?: number,
  ): BehaviorSubject<number> {
    const update = () => this.value.next(inputOffset(node, name));

    if (!this.value) {
      this.value = new BehaviorSubject<number>(inputOffset(node, name));
      this.projectManager.updates
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => update());
    }

    update();
    return this.value;
  }
}

type Flow = InputFlow | NodeFlow;

@Pipe({ name: "inputFlows" })
export class InputFlowsPipe implements PipeTransform {
  value: BehaviorSubject<Flow[]> | null = null;

  constructor(
    private projectManager: ProjectManager,
    private destroyRef: DestroyRef,
  ) {}

  transform(
    pipeline: Pipeline,
    node: string,
    input: string,
  ): BehaviorSubject<Flow[]> {
    const update = () => {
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
      this.value.next(flows);
    };

    if (!this.value) {
      this.value = new BehaviorSubject<Flow[]>([]);
      this.projectManager.updates
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => update());
    }

    update();

    return this.value;
  }
}

/**
 * The socket centre of a node output from the node's top edge (outputOffset),
 * kept current as the project changes, for the canvas's wire starts.
 */
@Pipe({ name: "outputOffset" })
export class OutputOffsetPipe implements PipeTransform {
  value: BehaviorSubject<number> | null = null;

  constructor(
    private projectManager: ProjectManager,
    private destroyRef: DestroyRef,
  ) {}

  transform(node: Node, name: string): BehaviorSubject<number> {
    const update = () => this.value.next(outputOffset(node, name));

    if (!this.value) {
      this.value = new BehaviorSubject<number>(outputOffset(node, name));
      this.projectManager.updates
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => update());
    }

    update();
    return this.value;
  }
}
