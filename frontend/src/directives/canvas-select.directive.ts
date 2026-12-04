import {
  computed,
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  input,
  Renderer2,
  output,
} from "@angular/core";
import { Box } from "src/types/box";
import { boxToCanvas, readViewport } from "src/utils/canvas-viewport";

/** Screen pixels the pointer must travel before a press becomes a marquee. */
const SELECT_THRESHOLD = 3;

const INTERACTIVE =
  "a, button, input, textarea, select, label, [contenteditable]";

/** Marquee bounds on the canvas, in canvas px. */
export type SelectArea = Box;

/**
 * Draws a selection marquee over the host (the canvas pane) with Shift + left
 * button on empty space (anything not matching `ignore`) and emits its canvas
 * bounds while it changes. The host may be scaled: pass the same `zoom`. A
 * marquee that moved swallows the click that follows it. Pointer moves are
 * listened to outside the template: only a marquee being drawn emits.
 */
@Directive({
  selector: "[canvasSelect]",
  host: {
    "(pointerdown)": "start($event)",
    "(pointerup)": "end($event)",
    "(pointercancel)": "end($event)",
  },
  standalone: false,
})
export class CanvasSelectDirective {
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly renderer = inject(Renderer2);

  readonly config = input.required<{
    ignore?: string;
    zoom?: number;
    disabled?: boolean;
  }>({ alias: "canvasSelect" });

  private readonly ignore = computed(() => {
    const { ignore } = this.config();
    return ignore ? `${INTERACTIVE}, ${ignore}` : INTERACTIVE;
  });
  private readonly zoom = computed(() => this.config().zoom || 1);
  private readonly disabled = computed(() => !!this.config().disabled);

  private area: {
    pointer: number;
    x: number;
    y: number;
    moved: boolean;
  } | null = null;
  private marquee: HTMLElement | null = null;
  private suppressClick = false;

  /** A marquee starts: the consumer may remember the current selection. */
  readonly selectStart = output<void>();

  readonly selecting = output<SelectArea>();

  private readonly onClickCapture = (event: MouseEvent) => {
    if (this.suppressClick) {
      this.suppressClick = false;
      event.stopPropagation();
      event.preventDefault();
    }
  };

  private readonly onPointerMove = (event: PointerEvent) => this.move(event);

  constructor() {
    const host = this.hostRef.nativeElement;
    host.addEventListener("click", this.onClickCapture, true);
    host.addEventListener("pointermove", this.onPointerMove);
    inject(DestroyRef).onDestroy(() => {
      host.removeEventListener("click", this.onClickCapture, true);
      host.removeEventListener("pointermove", this.onPointerMove);
      this.removeMarquee();
    });
  }

  start(event: PointerEvent) {
    if (
      this.disabled() ||
      this.area ||
      event.pointerType === "touch" ||
      event.button !== 0 ||
      !event.shiftKey
    ) {
      return;
    }

    const target = event.target as Element;
    if (target.closest(this.ignore())) {
      return;
    }

    // Keeps the browser from selecting text while the marquee is drawn.
    event.preventDefault();

    this.hostRef.nativeElement.setPointerCapture?.(event.pointerId);
    this.area = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: false,
    };
    this.suppressClick = false;
  }

  private move(event: PointerEvent) {
    const area = this.area;
    if (!area || area.pointer !== event.pointerId) {
      return;
    }

    const dx = event.clientX - area.x;
    const dy = event.clientY - area.y;
    if (!area.moved && Math.hypot(dx, dy) < SELECT_THRESHOLD) {
      return;
    }
    if (!area.moved) {
      area.moved = true;
      this.selectStart.emit();
    }

    const view = readViewport(this.hostRef.nativeElement, this.zoom());
    const bounds: SelectArea = boxToCanvas(view, {
      left: Math.min(area.x, event.clientX),
      top: Math.min(area.y, event.clientY),
      right: Math.max(area.x, event.clientX),
      bottom: Math.max(area.y, event.clientY),
    });
    this.draw(bounds);
    this.selecting.emit(bounds);
  }

  end(event: PointerEvent) {
    const area = this.area;
    if (!area || area.pointer !== event.pointerId) {
      return;
    }

    this.hostRef.nativeElement.releasePointerCapture?.(event.pointerId);
    this.area = null;
    this.removeMarquee();
    if (area.moved) {
      this.suppressClick = true;
      // The click, if any, is dispatched right after pointerup.
      setTimeout(() => (this.suppressClick = false));
    }
  }

  private draw({ x, y, w, h }: SelectArea) {
    const host = this.hostRef.nativeElement;
    if (!this.marquee) {
      this.marquee = this.renderer.createElement("div");
      this.renderer.addClass(this.marquee, "marquee");
      this.renderer.appendChild(host, this.marquee);
    }

    // The host is scaled, so canvas px are its own px.
    const styles = {
      left: `${x}px`,
      top: `${y}px`,
      width: `${w}px`,
      height: `${h}px`,
    };
    for (const [style, value] of Object.entries(styles)) {
      this.renderer.setStyle(this.marquee, style, value);
    }
  }

  private removeMarquee() {
    if (this.marquee) {
      this.marquee.remove();
      this.marquee = null;
    }
  }
}
