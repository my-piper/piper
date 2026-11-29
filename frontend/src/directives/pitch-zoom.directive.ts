import {
  Directive,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  Output,
  Renderer2,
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
 * the keyboard, or `zoomBy`/`zoomTo`/`fit` from a template reference.
 */
@Directive({
  selector: "[pitchZoom]",
  exportAs: "pitchZoom",
  standalone: false,
})
export class PitchZoomDirective {
  zoom = 1;

  /** Elements `fit()` frames; everything else in the host is ignored. */
  private items = "";

  @Input("pitchZoom")
  set config({ zoom, items }: { zoom: number; items?: string }) {
    this.zoom = zoom ?? 1;
    this.items = items ?? "";
    this.apply();
  }

  @Output("zoom")
  updated = new EventEmitter<number>();

  constructor(
    private hostRef: ElementRef<HTMLElement>,
    private renderer: Renderer2,
  ) {
    this.renderer.setStyle(hostRef.nativeElement, "transform-origin", "0 0");
  }

  private apply() {
    const el = this.hostRef.nativeElement;
    this.renderer.setStyle(el, "transform", `scale(${this.zoom})`);
  }

  @HostListener("wheel", ["$event"])
  onWheel(event: WheelEvent) {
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

  @HostListener("document:keydown", ["$event"])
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
