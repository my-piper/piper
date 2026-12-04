import { DestroyRef, Pipe, PipeTransform } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { BehaviorSubject } from "rxjs";
import { InputFlow } from "src/models/input-flow";
import { Node } from "src/models/node";
import { NodeFlow } from "src/models/node-flow";
import { Pipeline } from "src/models/pipeline";
import { ProjectManager } from "src/services/project.manager";
import { inputOffset, outputOffset } from "src/utils/node-layout";

@Pipe({
  name: "node",
  standalone: false,
})
export class NodePipe implements PipeTransform {
  value: BehaviorSubject<Node> | null = null;

  constructor(
    private projectManager: ProjectManager,
    private destroyRef: DestroyRef,
  ) {}

  transform(pipeline: Pipeline, id: string): BehaviorSubject<Node> {
    const update = () => {
      // A deleted node's wires go with the canvas's next render, which may
      // come after this update: they keep the node they had until then.
      const node = pipeline.nodes.get(id);
      if (node) {
        this.value.next(node);
      }
    };

    if (!this.value) {
      this.value = new BehaviorSubject<Node>(null);
      this.projectManager.updates
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => update());
    }

    update();

    return this.value;
  }
}

/**
 * The socket centre of a node input from the node's top edge (nodeLayout),
 * kept current as the project changes, for the canvas's wire ends.
 */
@Pipe({
  name: "inputOffset",
  standalone: false,
})
export class InputOffsetPipe implements PipeTransform {
  value: BehaviorSubject<number> | null = null;

  constructor(
    private projectManager: ProjectManager,
    private destroyRef: DestroyRef,
  ) {}

  transform(node: Node, name: string): BehaviorSubject<number> {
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

@Pipe({
  name: "inputFlows",
  standalone: false,
})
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
@Pipe({
  name: "outputOffset",
  standalone: false,
})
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
