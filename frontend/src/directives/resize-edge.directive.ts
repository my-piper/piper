import { Directive, ElementRef, input, output } from "@angular/core";
import { snapHeight, snapRows, snapWidth } from "src/utils/node-layout";

export type WidthChange = { width: number; done: boolean };

/**
 * A corner's sizes: `height` is `null` without `resizeHeightOf`. `grown` is
 * how far the box has grown since the press, in canvas px, for a box placed
 * by another point than its top-left to keep that corner where it is.
 */
export type SizeChange = {
  width: number;
  height: number | null;
  done: boolean;
  grown: { x: number; y: number };
};

export type RowsChange = { rows: number; done: boolean };

/**
 * A canvas box's resize handle (#321, #525, #629). Dragging it emits the
 * box's width, divided by the canvas zoom and snapped to the node width step;
 * `done` on release, when the canvas saves. A double-click asks for the
 * box's default size.
 *
 * `appResizeEdge` names the side the handle sits on: a left handle grows the
 * box as it moves left, so a box anchored by its right edge keeps it in place.
 * A `bottom-right` corner (#839) emits `sizeChange` instead of `widthChange`:
 * the width and, with `resizeHeightOf`, the height of that element inside
 * the box, snapped to the editor height step, with how far the box has grown
 * since the press; a node's grip, whose height follows its content, is a
 * `right` handle instead (#840), as is an output's (#844). A `bottom`
 * handle (#670) sets the box's height only, in whole node rows from
 * `resizeHeightFrom`, and emits `rowsChange`.
 */
@Directive({
  selector: "[appResizeEdge]",
  host: {
    "(pointerdown)": "start($event)",
    "(mousedown)": "swallow($event)",
    "(click)": "swallow($event)",
    "(dblclick)": "reset($event)",
  },
})
export class ResizeEdgeDirective {
  readonly edge = input<"left" | "right" | "bottom-right" | "bottom">("right", {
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
  readonly widthChange = output<WidthChange>();

  readonly sizeChange = output<SizeChange>();

  readonly rowsChange = output<RowsChange>();

  readonly widthReset = output<void>();

  constructor(private ref: ElementRef<HTMLElement>) {}

  get corner() {
    return this.edge() === "bottom-right";
  }

  get bottom() {
    return this.edge() === "bottom";
  }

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
    const startBox = box.offsetHeight;
    const startSized = sized?.offsetHeight ?? 0;
    const direction = this.edge() === "left" ? -1 : 1;
    const startX = event.clientX;
    const startY = event.clientY;
    let size: { width: number; height: number | null } | null = null;
    let rows: number | null = null;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // A pointer the browser doesn't track (synthetic): moves still arrive.
    }

    const emit = (done: boolean) => {
      if (this.bottom) {
        if (rows !== null) {
          this.rowsChange.emit({ rows, done });
        }
        return;
      }
      if (!size) {
        return;
      }
      if (this.corner) {
        // The box's height follows its width too (an image's preview), and
        // the sizes emitted so far are drawn between pointer events: its
        // measured growth, besides the element whose height is set here.
        const others =
          box.offsetHeight -
          startBox -
          ((sized?.offsetHeight ?? 0) - startSized);
        const grown = {
          x: size.width - startWidth,
          y: others + (size.height === null ? 0 : size.height - startHeight),
        };
        this.sizeChange.emit({ ...size, done, grown });
      } else {
        this.widthChange.emit({ width: size.width, done });
      }
    };

    const move = (e: PointerEvent) => {
      if (this.bottom) {
        const next = snapRows(startHeight + (e.clientY - startY) / zoom);
        if (rows === null && e.clientY === startY) {
          return;
        }
        if (next !== rows) {
          rows = next;
          emit(false);
        }
        return;
      }
      // A press that hasn't moved keeps a content-sized box unsized.
      const tall = this.corner && !!sized;
      const dy = tall ? e.clientY - startY : 0;
      if (size === null && e.clientX === startX && dy === 0) {
        return;
      }
      const next = {
        width: snapWidth(
          startWidth + (direction * (e.clientX - startX)) / zoom,
        ),
        height: tall ? snapHeight(startHeight + dy / zoom) : null,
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
  swallow(event: Event) {
    event.stopPropagation();
  }

  reset(event: MouseEvent) {
    event.stopPropagation();
    this.widthReset.emit();
  }
}
