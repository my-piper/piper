import {
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  input,
  Renderer2,
  output,
  untracked,
} from "@angular/core";
import {
  applyScroll,
  boxToCanvas,
  centeredScroll,
  readViewport,
  zoomedScroll,
} from "src/utils/canvas-viewport";

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 2;
/** Multiplier applied by the zoom buttons and keyboard shortcuts. */
export const ZOOM_STEP = 1.2;
const ZOOM_SPEED = 0.01;
/** Caps a single wheel notch so mouse wheels zoom as smoothly as trackpads. */
const MAX_WHEEL_DELTA = 25;
const LINE_HEIGHT = 16;
const FIT_PADDING = 40;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || !!target.closest("input, textarea, select"))
  );
}

type Origin = { clientX: number; clientY: number };

/**
 * Scales the host inside its scrolling parent: ctrl/cmd + wheel (and trackpad
 * pinch) around the cursor, ctrl/cmd + `=`/`-`/`0` and shift + `1` (fit) from
 * the keyboard, or `zoomBy`/`zoomTo`/`fit` from a template reference. Wheel
 * events are listened to outside the template: plain scrolling doesn't
 * refresh the canvas.
 */
@Directive({
  selector: "[pitchZoom]",
  host: {
    "(document:keydown)": "onKey($event)",
  },
  exportAs: "pitchZoom",
  standalone: false,
})
export class PitchZoomDirective {
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly renderer = inject(Renderer2);

  readonly config = input.required<{ zoom: number; items?: string }>({
    alias: "pitchZoom",
  });

  /**
   * The scale shown. Wheel and keys change it at once, before the scroll is
   * adjusted to it; the canvas stores it and passes it back in `config`.
   */
  zoom = 1;

  readonly updated = output<number>({ alias: "zoom" });

  constructor() {
    const host = this.hostRef.nativeElement;
    this.renderer.setStyle(host, "transform-origin", "0 0");

    // Applies a zoom set from outside, as the canvas loads or stores one.
    effect(() => {
      const zoom = this.config().zoom ?? 1;
      untracked(() => {
        this.zoom = zoom;
        this.apply();
      });
    });

    // Not passive: ctrl/cmd + wheel keeps the page from zooming.
    const wheel = (event: WheelEvent) => this.onWheel(event);
    host.addEventListener("wheel", wheel, { passive: false });
    inject(DestroyRef).onDestroy(() =>
      host.removeEventListener("wheel", wheel),
    );
  }

  /** Elements `fit()` frames; everything else in the host is ignored. */
  private get items() {
    return this.config().items ?? "";
  }

  private apply() {
    const el = this.hostRef.nativeElement;
    this.renderer.setStyle(el, "transform", `scale(${this.zoom})`);
  }

  private onWheel(event: WheelEvent) {
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }

    event.preventDefault();

    const delta =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? event.deltaY * LINE_HEIGHT
        : event.deltaY;
    const step = clamp(delta, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA);
    this.zoomTo(this.zoom * Math.exp(-step * ZOOM_SPEED), event);
  }

  onKey(event: KeyboardEvent) {
    if (isEditable(event.target) || event.altKey) {
      return;
    }

    const modifier = event.ctrlKey || event.metaKey;
    if (modifier && (event.key === "=" || event.key === "+")) {
      this.zoomBy(ZOOM_STEP);
    } else if (modifier && event.key === "-") {
      this.zoomBy(1 / ZOOM_STEP);
    } else if (modifier && event.key === "0") {
      this.zoomTo(1);
    } else if (!modifier && event.shiftKey && event.code === "Digit1") {
      this.fit();
    } else {
      return;
    }

    event.preventDefault();
  }

  zoomBy(factor: number, origin?: Origin) {
    this.zoomTo(this.zoom * factor, origin);
  }

  /** Zooms keeping the point under `origin` (default: viewport center) fixed. */
  zoomTo(zoom: number, origin?: Origin) {
    const newZoom = +clamp(zoom, MIN_SCALE, MAX_SCALE).toFixed(3);
    if (newZoom === this.zoom) {
      return;
    }

    const pane = this.hostRef.nativeElement;
    const at = origin ? { x: origin.clientX, y: origin.clientY } : undefined;
    const scroll = zoomedScroll(readViewport(pane, this.zoom), newZoom, at);

    this.zoom = newZoom;
    this.apply();
    applyScroll(pane, scroll);

    this.updated.emit(this.zoom);
  }

  /** Zooms (never above 100%) and scrolls so that all `items` are visible. */
  fit() {
    const pane = this.hostRef.nativeElement;
    const items = this.items
      ? Array.from(pane.querySelectorAll<HTMLElement>(this.items))
      : [];
    if (items.length === 0) {
      this.zoomTo(1);
      applyScroll(pane, { left: 0, top: 0 });
      return;
    }

    const view = readViewport(pane, this.zoom);
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const item of items) {
      const r = item.getBoundingClientRect();
      left = Math.min(left, r.left);
      top = Math.min(top, r.top);
      right = Math.max(right, r.right);
      bottom = Math.max(bottom, r.bottom);
    }
    const box = boxToCanvas(view, { left, top, right, bottom });

    const viewW = view.frame.w - FIT_PADDING * 2;
    const viewH = view.frame.h - FIT_PADDING * 2;
    const zoom = +clamp(
      Math.min(viewW / box.w, viewH / box.h, 1),
      MIN_SCALE,
      MAX_SCALE,
    ).toFixed(3);

    const changed = zoom !== this.zoom;
    this.zoom = zoom;
    this.apply();
    applyScroll(pane, centeredScroll(view, box, zoom));

    if (changed) {
      this.updated.emit(this.zoom);
    }
  }
}
