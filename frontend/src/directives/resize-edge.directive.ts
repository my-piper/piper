import {
  Directive,
  ElementRef,
  EventEmitter,
  HostListener,
  Output,
  input,
} from "@angular/core";
import { snapHeight, snapWidth } from "src/utils/node-layout";

export type WidthChange = { width: number; done: boolean };

export type SizeChange = { width: number; height: number; done: boolean };

/**
 * A canvas box's resize handle (#321, #525, #629). Dragging it emits the
 * box's width, divided by the canvas zoom and snapped to the node width step;
 * `done` on release, when the canvas saves. A double-click asks for the
 * box's default size.
 *
 * `appResizeEdge` names the side the handle sits on: a left handle grows the
 * box as it moves left, so a box anchored by its right edge keeps it in place.
 * A `bottom-left` corner also sets the height of an element inside the box
 * (`resizeHeightOf`), snapped to the editor height step, and emits both
 * sizes as `sizeChange` instead of `widthChange`.
 */
@Directive({
  selector: "[appResizeEdge]",
  standalone: true,
})
export class ResizeEdgeDirective {
  readonly edge = input<"left" | "right" | "bottom-left">("right", {
    alias: "appResizeEdge",
  });

  /** A selector for the resized box, among the handle's ancestors. */
  readonly resizeBox = input.required<string>();

  /** The box's width when a drag starts; measured from the box when absent. */
  readonly resizeFrom = input<number | null>();

  /** A corner's selector, inside the box, for the element it sets the height of. */
  readonly resizeHeightOf = input<string>();

  /** That element's height when a drag starts; measured when absent. */
  readonly resizeHeightFrom = input<number | null>();

  /**
   * Not named `resize`: a `(resize)` binding also catches the DOM's resize
   * events bubbling up from inside the box.
   */
  @Output()
  widthChange = new EventEmitter<WidthChange>();

  @Output()
  sizeChange = new EventEmitter<SizeChange>();

  @Output()
  widthReset = new EventEmitter<void>();

  constructor(private ref: ElementRef<HTMLElement>) {}

  get corner() {
    return this.edge() === "bottom-left";
  }

  @HostListener("pointerdown", ["$event"])
  start(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const handle = this.ref.nativeElement;
    const box = handle.closest<HTMLElement>(this.resizeBox()) ?? handle;
    const zoom = box.getBoundingClientRect().width / box.offsetWidth || 1;
    const startWidth = this.resizeFrom() || box.offsetWidth;
    const resizeHeightOf = this.resizeHeightOf();
    const sized = resizeHeightOf
      ? box.querySelector<HTMLElement>(resizeHeightOf)
      : null;
    const startHeight =
      this.resizeHeightFrom() || sized?.offsetHeight || box.offsetHeight;
    const direction = this.edge() === "right" ? 1 : -1;
    const startX = event.clientX;
    const startY = event.clientY;
    let size: { width: number; height: number } | null = null;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // A pointer the browser doesn't track (synthetic): moves still arrive.
    }

    const emit = (done: boolean) => {
      if (!size) {
        return;
      }
      if (this.corner) {
        this.sizeChange.emit({ ...size, done });
      } else {
        this.widthChange.emit({ width: size.width, done });
      }
    };

    const move = (e: PointerEvent) => {
      // A press that hasn't moved keeps a content-sized box unsized.
      const dy = this.corner ? e.clientY - startY : 0;
      if (size === null && e.clientX === startX && dy === 0) {
        return;
      }
      const next = {
        width: snapWidth(
          startWidth + (direction * (e.clientX - startX)) / zoom,
        ),
        height: this.corner ? snapHeight(startHeight + dy / zoom) : 0,
      };
      if (next.width !== size?.width || next.height !== size?.height) {
        size = next;
        emit(false);
      }
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      emit(true);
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
