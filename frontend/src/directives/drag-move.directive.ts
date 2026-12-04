import {
  computed,
  DestroyRef,
  DOCUMENT,
  Directive,
  ElementRef,
  inject,
  input,
  linkedSignal,
  Renderer2,
  output,
  signal,
} from "@angular/core";
import { Point } from "src/types/point";
import { readViewport, toCanvas } from "src/utils/canvas-viewport";

const MOVE_DELAY = 100;
const STOP_DELAY = 100;

export type DragMoveConfig = {
  position: Point;
  anchorX?: number;
  anchorY?: number;
  grid?: number;
  zoom: number;
  disabled?: boolean;
};

/**
 * Moves the host on its pane by dragging, snapped to a grid; emits the
 * position while it moves and on release. The document's mouse moves are
 * listened to only during a press, outside the template, so a page with many
 * draggable items doesn't refresh for every mouse move.
 */
@Directive({
  selector: "[appDragMove]",
  host: {
    "[attr.data-mode]": "mode()",
    "[style.left.px]": "position().x",
    "[style.top.px]": "position().y",
    "(mousedown)": "startMove($event)",
  },
  exportAs: "appDragMove",
  standalone: false,
})
export class DragMoveDirective {
  private readonly renderer = inject(Renderer2);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);

  readonly config = input.required<DragMoveConfig>({ alias: "appDragMove" });

  /** Where the host is: the configured position, or where it is dragged. */
  readonly position = linkedSignal<Point>(() => {
    const { x, y } = this.config().position;
    return { x, y };
  });

  private readonly anchorX = computed(() => this.config().anchorX ?? 0);
  private readonly anchorY = computed(() => this.config().anchorY ?? 0);
  private readonly grid = computed(() => this.config().grid ?? 10);

  readonly mode = signal<"default" | "move">("default");
  /** The host was just dragged: the click that ends the drag is not a pick. */
  readonly dragged = signal(false);

  private timers: {
    start: ReturnType<typeof setTimeout> | null;
    stop: ReturnType<typeof setTimeout> | null;
  } = {
    start: null,
    stop: null,
  };

  private shiftX = 0;
  private shiftY = 0;

  private hostW = 0;
  private hostH = 0;

  private readonly onMove = (event: MouseEvent) => this.move(event);
  private readonly onUp = () => this.stopMove();

  readonly moving = output<Point>();

  readonly moved = output<Point>();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timers.start);
      clearTimeout(this.timers.stop);
      this.unlisten();
    });
  }

  startMove(event: MouseEvent) {
    if (this.config().disabled) {
      return;
    }

    const target = event.target as HTMLElement;
    if (target.closest("a, button, input, textarea, select")) {
      return;
    }
    const { nativeElement: e } = this.hostRef;

    // Sizes and offsets in canvas px: offsetWidth/Height are unscaled.
    this.hostW = e.offsetWidth;
    this.hostH = e.offsetHeight;

    const view = this.viewport();
    const hostRect = e.getBoundingClientRect();
    const pointer = toCanvas(view, { x: event.clientX, y: event.clientY });
    const corner = toCanvas(view, { x: hostRect.left, y: hostRect.top });
    this.shiftX = pointer.x - corner.x;
    this.shiftY = pointer.y - corner.y;

    this.unlisten();
    this.document.addEventListener("mousemove", this.onMove);
    this.document.addEventListener("mouseup", this.onUp);

    clearTimeout(this.timers.start);
    this.timers.start = setTimeout(() => {
      this.mode.set("move");
      this.renderer.setStyle(e, "cursor", "grabbing");
    }, MOVE_DELAY);
  }

  private move(event: MouseEvent) {
    if (this.mode() !== "move") {
      return;
    }
    const pointer = toCanvas(this.viewport(), {
      x: event.clientX,
      y: event.clientY,
    });
    const grid = this.grid();

    let x = pointer.x - this.shiftX;
    let y = pointer.y - this.shiftY;

    x = Math.round(x / grid) * grid;
    y = Math.round(y / grid) * grid;

    x += this.hostW * this.anchorX();
    y += this.hostH * this.anchorY();

    // Styled at once: the canvas follows when it handles `moving`.
    const { nativeElement: e } = this.hostRef;
    this.renderer.setStyle(e, "left", `${x}px`);
    this.renderer.setStyle(e, "top", `${y}px`);
    this.position.set({ x, y });

    this.moving.emit({ x, y });
    this.dragged.set(true);
  }

  /** The canvas viewport of the pane the host sits on (its parent). */
  private viewport() {
    const pane = this.hostRef.nativeElement.parentElement as HTMLElement;
    return readViewport(pane, this.config().zoom);
  }

  private stopMove() {
    this.unlisten();
    clearTimeout(this.timers.start);
    if (this.mode() === "move") {
      this.mode.set("default");
      this.renderer.setStyle(this.hostRef.nativeElement, "cursor", "default");
      this.moved.emit(this.position());

      clearTimeout(this.timers.stop);
      this.timers.stop = setTimeout(() => this.dragged.set(false), STOP_DELAY);
    }
  }

  private unlisten() {
    this.document.removeEventListener("mousemove", this.onMove);
    this.document.removeEventListener("mouseup", this.onUp);
  }
}
