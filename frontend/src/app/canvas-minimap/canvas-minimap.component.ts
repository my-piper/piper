import {
  Component,
  computed,
  ElementRef,
  inject,
  input,
  output,
} from "@angular/core";
import { Pipeline } from "src/models/pipeline";
import { Box } from "src/types/box";
import {
  ioBox,
  minimapFrame,
  MinimapFrame,
  MINIMAP,
  toCanvas,
  toMap,
} from "src/utils/minimap";
import { nodeBox } from "src/utils/node-layout";

type MapBox = Box & { id: string; color?: string; kind?: string };

/**
 * An overview of the whole pipeline (#336): its nodes, its inputs and
 * outputs (#361), its group frames and the visible area. A click or drag on
 * it asks the canvas to centre the view on that point.
 */
@Component({
  selector: "app-canvas-minimap",
  templateUrl: "./canvas-minimap.component.html",
  styleUrls: ["./canvas-minimap.component.scss"],
})
export class CanvasMinimapComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly pipeline = input.required<Pipeline>();

  /**
   * Counts the canvas's changes to the pipeline: it moves and edits nodes,
   * groups, inputs and outputs in place, so the map is redrawn on each.
   */
  readonly changes = input(0);

  /** The visible area, in canvas px. */
  readonly view = input.required<Box>();

  /** A canvas point to centre the view on. */
  readonly centerAt = output<{
    x: number;
    y: number;
  }>();

  readonly size = MINIMAP;

  /** Everything drawn, in map px. */
  readonly drawing = computed(() => {
    this.changes();
    const nodes = [...(this.pipeline().nodes ?? new Map())].map(
      ([id, node]) => ({
        id,
        ...nodeBox(node),
        color: node.arrange?.color,
      }),
    );
    const groups = [...(this.pipeline().layout?.groups ?? new Map())].map(
      ([id, g]) => ({ id, x: g.x, y: g.y, w: g.w, h: g.h, color: g.color }),
    );
    const io = [
      ...[...(this.pipeline().inputs ?? new Map())].map(([id, input]) => ({
        id: `input:${id}`,
        kind: "input",
        ...ioBox("input", input.arrange),
      })),
      ...[...(this.pipeline().outputs ?? new Map())].map(([id, output]) => ({
        id: `output:${id}`,
        kind: "output",
        ...ioBox("output", output.arrange),
      })),
    ];
    const frame = minimapFrame([...nodes, ...io, ...groups, this.view()]);
    const map = (b: MapBox): MapBox => ({ ...b, ...toMap(b, frame) });
    return {
      frame,
      nodes: nodes.map(map),
      io: io.map(map),
      groups: groups.map(map),
      view: toMap(this.view(), frame),
    };
  });

  /** Centres the view under the pointer, and follows it while dragged. */
  press(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const frame = this.drawing().frame;
    const target = event.currentTarget as HTMLElement;
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      // A pointer the browser doesn't track (synthetic): moves still arrive.
    }
    const go = (e: PointerEvent) => this.center(e, frame);
    const up = () => {
      target.removeEventListener("pointermove", go);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
    };
    target.addEventListener("pointermove", go);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
    go(event);
  }

  private center(event: PointerEvent, frame: MinimapFrame) {
    const rect = this.host.nativeElement.getBoundingClientRect();
    this.centerAt.emit(
      toCanvas(
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
        frame,
      ),
    );
  }
}
