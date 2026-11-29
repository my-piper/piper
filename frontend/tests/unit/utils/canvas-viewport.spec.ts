import {
  boxToCanvas,
  CanvasViewport,
  centeredScroll,
  inFrame,
  readViewport,
  roundPoint,
  scrollOf,
  toCanvas,
  toClient,
  visibleArea,
  zoomedScroll,
} from "src/utils/canvas-viewport";

/** A scroller at client (left, top), 800 × 600, scrolled by `scroll`. */
function viewport(
  zoom: number,
  scroll = { left: 0, top: 0 },
  at = { left: 40, top: 60 },
): CanvasViewport {
  return {
    zoom,
    origin: { x: at.left - scroll.left, y: at.top - scroll.top },
    frame: { x: at.left, y: at.top, w: 800, h: 600 },
  };
}

describe("canvas viewport", () => {
  const zooms = [0.2, 0.5, 1, 1.5, 2];
  const scrolls = [
    { left: 0, top: 0 },
    { left: 120, top: 45 },
    { left: 2500, top: 1800 },
  ];

  it("converts client points to canvas points and back at any zoom and scroll", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 333, y: 71 },
      { x: 1490.5, y: 2604.25 },
    ];

    for (const zoom of zooms) {
      for (const scroll of scrolls) {
        const view = viewport(zoom, scroll);
        for (const point of points) {
          const client = toClient(view, point);

          const back = toCanvas(view, client);

          expect(back.x).toBeCloseTo(point.x, 9);
          expect(back.y).toBeCloseTo(point.y, 9);
        }
      }
    }
  });

  it("measures from the pane's corner and divides by the zoom", () => {
    const view = viewport(2, { left: 100, top: 50 });

    const point = toCanvas(view, { x: 40 + 300, y: 60 + 150 });

    // 300 + 100 scrolled = 400 screen px from the pane = 200 canvas px.
    expect(point).toEqual({ x: 200, y: 100 });
  });

  it("gives the scroll and the visible canvas area", () => {
    const view = viewport(0.5, { left: 100, top: 50 });

    const scroll = scrollOf(view);
    const area = visibleArea(view);

    expect(scroll).toEqual({ left: 100, top: 50 });
    expect(area).toEqual({ x: 200, y: 100, w: 1600, h: 1200 });
  });

  it("turns a client rectangle into a canvas box", () => {
    const view = viewport(2, { left: 20, top: 0 });

    const box = boxToCanvas(view, {
      left: 40,
      top: 60,
      right: 240,
      bottom: 160,
    });

    expect(box).toEqual({ x: 10, y: 0, w: 100, h: 50 });
  });

  it("knows whether a client point is over the visible area", () => {
    const view = viewport(1);

    const inside = inFrame(view, { x: 440, y: 360 });
    const left = inFrame(view, { x: 39, y: 360 });
    const below = inFrame(view, { x: 440, y: 661 });

    expect([inside, left, below]).toEqual([true, false, false]);
  });

  it("centres a canvas point or box in the view", () => {
    for (const zoom of zooms) {
      const view = viewport(zoom, { left: 77, top: 13 });

      const scroll = centeredScroll(view, { x: 1000, y: 700 }, zoom);
      const boxScroll = centeredScroll(
        view,
        { x: 900, y: 650, w: 200, h: 100 },
        zoom,
      );
      const centred = viewport(zoom, scroll);
      const middle = toCanvas(centred, { x: 40 + 400, y: 60 + 300 });

      expect(boxScroll).toEqual(scroll);
      expect(middle.x).toBeCloseTo(1000, 9);
      expect(middle.y).toBeCloseTo(700, 9);
    }
  });

  it("keeps the canvas point under the pointer, or mid-view, while zooming", () => {
    for (const scroll of scrolls) {
      const view = viewport(1, scroll);
      const pointer = { x: 140, y: 160 };
      const before = toCanvas(view, pointer);
      const middle = toCanvas(view, { x: 440, y: 360 });

      const zoomed = viewport(1.5, zoomedScroll(view, 1.5, pointer));
      const centred = viewport(0.5, zoomedScroll(view, 0.5));

      const after = toCanvas(zoomed, pointer);
      expect(after.x).toBeCloseTo(before.x, 9);
      expect(after.y).toBeCloseTo(before.y, 9);
      const stays = toCanvas(centred, { x: 440, y: 360 });
      expect(stays.x).toBeCloseTo(middle.x, 9);
      expect(stays.y).toBeCloseTo(middle.y, 9);
    }
  });

  it("rounds a point to whole px", () => {
    const point = roundPoint({ x: 10.5, y: -3.4 });

    expect(point).toEqual({ x: 11, y: -3 });
  });

  it("reads the viewport of a scaled pane from the DOM", () => {
    const scroller = document.createElement("div");
    scroller.style.cssText =
      "position: fixed; left: 30px; top: 20px; width: 400px; height: 300px; overflow: scroll; border: 2px solid";
    const pane = document.createElement("div");
    pane.style.cssText =
      "position: absolute; left: 0; top: 0; width: 5000px; height: 5000px; transform: scale(2); transform-origin: 0 0";
    scroller.appendChild(pane);
    document.body.appendChild(scroller);
    scroller.scrollLeft = 100;
    scroller.scrollTop = 40;

    const view = readViewport(pane, 2);
    const width = scroller.clientWidth;
    scroller.remove();

    expect(view.zoom).toBe(2);
    expect(view.frame.x).toBe(32);
    expect(view.frame.y).toBe(22);
    expect(view.frame.w).toBe(width);
    expect(scrollOf(view)).toEqual({ left: 100, top: 40 });
  });
});
