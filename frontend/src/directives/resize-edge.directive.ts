import {
  Directive,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  Output,
} from "@angular/core";
import { snapWidth } from "src/utils/node-layout";

export type WidthChange = { width: number; done: boolean };

/**
 * A canvas box's resize handle (#321, #525). Dragging it emits the box's
 * width, divided by the canvas zoom and snapped to the node width step;
 * `done` on release, when the canvas saves. A double-click asks for the
 * box's default width.
 *
 * `appResizeEdge` names the side the handle sits on: a left handle grows the
 * box as it moves left, so a box anchored by its right edge keeps it in place.
 */
@Directive({
  selector: "[appResizeEdge]",
  standalone: true,
})
export class ResizeEdgeDirective {
  @Input("appResizeEdge")
  edge: "left" | "right" = "right";

  /** A selector for the resized box, among the handle's ancestors. */
  @Input({ required: true })
  resizeBox!: string;

  /** The box's width when a drag starts; measured from the box when absent. */
  @Input()
  resizeFrom: number | null | undefined;

  /**
   * Not named `resize`: a `(resize)` binding also catches the DOM's resize
   * events bubbling up from inside the box.
   */
  @Output()
  widthChange = new EventEmitter<WidthChange>();

  @Output()
  widthReset = new EventEmitter<void>();

  constructor(private ref: ElementRef<HTMLElement>) {}

  @HostListener("pointerdown", ["$event"])
  start(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const handle = this.ref.nativeElement;
    const box = handle.closest<HTMLElement>(this.resizeBox) ?? handle;
    const zoom = box.getBoundingClientRect().width / box.offsetWidth || 1;
    const startWidth = this.resizeFrom || box.offsetWidth;
    const direction = this.edge === "left" ? -1 : 1;
    const startX = event.clientX;
    let width: number | null = null;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // A pointer the browser doesn't track (synthetic): moves still arrive.
    }

    const move = (e: PointerEvent) => {
      // A press that hasn't moved keeps a content-sized box unsized.
      if (width === null && e.clientX === startX) {
        return;
      }
      const next = snapWidth(
        startWidth + (direction * (e.clientX - startX)) / zoom,
      );
      if (next !== width) {
        width = next;
        this.widthChange.emit({ width, done: false });
      }
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      if (width !== null) {
        this.widthChange.emit({ width, done: true });
      }
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  /** The box's own drag and pick listen to these: the handle keeps them. */
  @HostListener("mousedown", ["$event"])
  @HostListener("click", ["$event"])
  swallow(event: Event) {
    event.stopPropagation();
  }

  @HostListener("dblclick", ["$event"])
  reset(event: MouseEvent) {
    event.stopPropagation();
    this.widthReset.emit();
  }
}
