import {
  computed,
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  input,
  signal,
} from "@angular/core";

/** Screen pixels the pointer must travel before a press becomes a pan. */
const PAN_THRESHOLD = 3;

const INTERACTIVE =
  "a, button, input, textarea, select, label, [contenteditable]";

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || !!target.closest("input, textarea, select"))
  );
}

/**
 * Pans a scroll container by dragging: left button on empty space (anything
 * not matching `ignore`), middle button anywhere, or Space + left button
 * anywhere. Shift + left button on empty space is left to the selection
 * marquee. A pan that moved swallows the click that follows it. Pointer moves
 * are listened to outside the template, so they never refresh the canvas.
 */
@Directive({
  selector: "[canvasPan]",
  host: {
    "[attr.data-pan]": "state()",
    "(pointerdown)": "start($event)",
    "(pointerup)": "end($event)",
    "(pointercancel)": "end($event)",
    "(document:keydown)": "keyDown($event)",
    "(document:keyup)": "keyUp($event)",
    "(window:blur)": "blur()",
  },
  standalone: false,
})
export class CanvasPanDirective {
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly config = input<{ ignore?: string } | "">("", {
    alias: "canvasPan",
  });

  private readonly ignore = computed(() => {
    const config = this.config();
    const ignore = config ? config.ignore : null;
    return ignore ? `${INTERACTIVE}, ${ignore}` : INTERACTIVE;
  });

  private readonly space = signal(false);
  /** A pan moved past the threshold: the cursor shows it. */
  private readonly panning = signal(false);
  private pan: {
    pointer: number;
    x: number;
    y: number;
    left: number;
    top: number;
    moved: boolean;
  } | null = null;
  private suppressClick = false;

  readonly state = computed(() =>
    this.panning() ? "panning" : this.space() ? "ready" : null,
  );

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
    });
  }

  start(event: PointerEvent) {
    if (event.pointerType === "touch" || this.pan) {
      return;
    }

    const target = event.target as Element;
    const middle = event.button === 1;
    const left =
      event.button === 0 &&
      (this.space() || (!event.shiftKey && !target.closest(this.ignore())));
    if (!middle && !left) {
      return;
    }

    // Keeps the browser from selecting text, autoscrolling (middle button)
    // and firing the mousedown that starts a node drag (Space + drag).
    event.preventDefault();

    const el = this.hostRef.nativeElement;
    el.setPointerCapture?.(event.pointerId);
    this.pan = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: el.scrollLeft,
      top: el.scrollTop,
      moved: false,
    };
    this.suppressClick = false;
  }

  private move(event: PointerEvent) {
    const pan = this.pan;
    if (!pan || pan.pointer !== event.pointerId) {
      return;
    }

    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    if (!pan.moved && Math.hypot(dx, dy) < PAN_THRESHOLD) {
      return;
    }
    if (!pan.moved) {
      pan.moved = true;
      this.panning.set(true);
    }

    const el = this.hostRef.nativeElement;
    el.scrollLeft = pan.left - dx;
    el.scrollTop = pan.top - dy;
  }

  end(event: PointerEvent) {
    const pan = this.pan;
    if (!pan || pan.pointer !== event.pointerId) {
      return;
    }

    this.hostRef.nativeElement.releasePointerCapture?.(event.pointerId);
    this.pan = null;
    this.panning.set(false);
    if (pan.moved) {
      this.suppressClick = true;
      // The click, if any, is dispatched right after pointerup.
      setTimeout(() => (this.suppressClick = false));
    }
  }

  keyDown(event: KeyboardEvent) {
    if (event.code !== "Space" || isEditable(event.target)) {
      return;
    }
    if (
      event.target instanceof HTMLElement &&
      event.target.closest(INTERACTIVE)
    ) {
      return;
    }

    event.preventDefault();
    this.space.set(true);
  }

  keyUp(event: KeyboardEvent) {
    if (event.code === "Space") {
      this.space.set(false);
    }
  }

  blur() {
    this.space.set(false);
  }
}
