import { Box } from "src/types/box";
import { Point } from "src/types/point";

/**
 * Where the canvas is on screen (#397): the one model behind every
 * conversion between client px (pointer events, bounding rects) and canvas px
 * (node arrange, group frames). It is a plain value; `readViewport` takes it
 * from the DOM at the moment of an event.
 *
 * The pane (canvas point 0, 0) sits at the top-left corner of the scroller's
 * content and is scaled from there, so the scroll offset is the distance from
 * the pane's corner to the scroller's.
 */
export type CanvasViewport = {
  /** Screen px per canvas px. */
  zoom: number;
  /** Where canvas point (0, 0) is, in client px; it moves with the scroll. */
  origin: Point;
  /** The scroller's visible area (no scrollbars), in client px. */
  frame: Box;
};

/** A scroll offset of the scroller, in screen px. */
export type Scroll = { left: number; top: number };

/** A client point as a canvas point. */
export function toCanvas({ zoom, origin }: CanvasViewport, client: Point) {
  return {
    x: (client.x - origin.x) / zoom,
    y: (client.y - origin.y) / zoom,
  };
}

/** A canvas point as a client point. */
export function toClient({ zoom, origin }: CanvasViewport, canvas: Point) {
  return {
    x: origin.x + canvas.x * zoom,
    y: origin.y + canvas.y * zoom,
  };
}

/** A point in whole px, as the canvas stores positions. */
export function roundPoint({ x, y }: Point): Point {
  return { x: Math.round(x), y: Math.round(y) };
}

/** A client rectangle as a canvas box. */
export function boxToCanvas(
  view: CanvasViewport,
  rect: { left: number; top: number; right: number; bottom: number },
): Box {
  const { x, y } = toCanvas(view, { x: rect.left, y: rect.top });
  const end = toCanvas(view, { x: rect.right, y: rect.bottom });
  return { x, y, w: end.x - x, h: end.y - y };
}

/** Whether a client point is over the scroller's visible area. */
export function inFrame({ frame }: CanvasViewport, client: Point) {
  return (
    client.x >= frame.x &&
    client.x <= frame.x + frame.w &&
    client.y >= frame.y &&
    client.y <= frame.y + frame.h
  );
}

/** The scroller's scroll offset. */
export function scrollOf({ origin, frame }: CanvasViewport): Scroll {
  return { left: frame.x - origin.x, top: frame.y - origin.y };
}

/** The canvas area the scroller shows. */
export function visibleArea(view: CanvasViewport): Box {
  const { left, top } = scrollOf(view);
  const { zoom, frame } = view;
  return {
    x: left / zoom,
    y: top / zoom,
    w: frame.w / zoom,
    h: frame.h / zoom,
  };
}

/** The scroll that puts the centre of a canvas box (or a point) mid-view at `zoom`. */
export function centeredScroll(
  { frame }: CanvasViewport,
  box: Box | Point,
  zoom: number,
): Scroll {
  const { w = 0, h = 0 } = box as Partial<Box>;
  return {
    left: (box.x + w / 2) * zoom - frame.w / 2,
    top: (box.y + h / 2) * zoom - frame.h / 2,
  };
}

/**
 * The scroll that keeps the canvas point under `client` (default: the middle
 * of the view) where it is when the zoom changes to `zoom`.
 */
export function zoomedScroll(
  view: CanvasViewport,
  zoom: number,
  client?: Point,
): Scroll {
  const { frame } = view;
  const at = client ?? { x: frame.x + frame.w / 2, y: frame.y + frame.h / 2 };
  const point = toCanvas(view, at);
  return {
    left: point.x * zoom - (at.x - frame.x),
    top: point.y * zoom - (at.y - frame.y),
  };
}

/**
 * The viewport of a canvas pane scaled by `zoom` inside its scroller (the
 * pane's parent element).
 */
export function readViewport(pane: HTMLElement, zoom: number): CanvasViewport {
  const scroller = pane.parentElement ?? pane;
  const origin = pane.getBoundingClientRect();
  const outer = scroller.getBoundingClientRect();
  return {
    zoom,
    origin: { x: origin.left, y: origin.top },
    frame: {
      x: outer.left + scroller.clientLeft,
      y: outer.top + scroller.clientTop,
      w: scroller.clientWidth,
      h: scroller.clientHeight,
    },
  };
}

/** Sets the scroller of a canvas pane to `scroll`. */
export function applyScroll(pane: HTMLElement, { left, top }: Scroll) {
  const scroller = pane.parentElement ?? pane;
  scroller.scrollLeft = left;
  scroller.scrollTop = top;
}
