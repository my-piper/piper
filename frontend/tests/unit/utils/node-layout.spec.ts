import { Arrange } from "src/models/arrange";
import { Node } from "src/models/node";
import { toInstance } from "src/utils/models";
import {
  inputOffset,
  nodeBox,
  nodeLayout,
  nodeTop,
  outputOffset,
  snapRows,
  inputMinWidth,
  snapWidth,
  widgetKind,
} from "src/utils/node-layout";

function node(inputs: object, outputs: object = {}) {
  return toInstance({ _id: "n", title: "N", inputs, outputs }, Node);
}

describe("node layout", () => {
  it("gives scalar and choice inputs a widget, others a socket", () => {
    const n = node({
      image: { order: 1, type: "image", featured: true },
      steps: { order: 2, type: "integer", featured: true },
      mode: { order: 3, type: "json", featured: true, enum: ["a", "b"] },
      hidden: { order: 4, type: "string" },
    });

    const kinds = [...n.inputs.values()].map(widgetKind);

    expect(kinds).toEqual([null, "number", "choice", null]);
  });

  it("puts socket rows first and widget rows after them", () => {
    const n = node(
      {
        image: { order: 1, type: "image", featured: true },
        prompt: { order: 2, type: "string", featured: true, multiline: true },
        steps: { order: 3, type: "integer", featured: true },
      },
      { a: { type: "image" }, b: { type: "json" } },
    );

    const layout = nodeLayout(n);

    // Same centre as the old (i + 1) × 22 + 20 for socket rows.
    expect(layout.sockets.map(({ id, y }) => [id, y])).toEqual([["image", 42]]);
    // Two socket rows (outputs), the ports' padding, then 3 + 1 widget rows.
    expect(layout.widgets.map(({ id, y, rows }) => [id, y, rows])).toEqual([
      ["prompt", 90, 3],
      ["steps", 156, 1],
    ]);
    expect(layout.height).toBe(171);
    expect(inputOffset(n, "steps")).toBe(156);
  });

  it("points a missing input at the title bar", () => {
    const offset = inputOffset(node({}), "gone");

    expect(offset).toBe(14);
  });

  it("puts every socket of a collapsed node on its title bar", () => {
    const n = node(
      {
        image: { order: 1, type: "image", featured: true },
        steps: { order: 2, type: "integer", featured: true },
      },
      { a: { type: "image" }, b: { type: "json" } },
    );
    n.arrange = toInstance({ x: 0, y: 0, collapsed: true }, Arrange);

    const layout = nodeLayout(n);

    expect(layout).toEqual({ sockets: [], widgets: [], height: 28 });
    expect([inputOffset(n, "image"), inputOffset(n, "steps")]).toEqual([
      14, 14,
    ]);
    expect([outputOffset(n, "a"), outputOffset(n, "b")]).toEqual([14, 14]);
  });

  describe("multi-line widget rows (#670)", () => {
    function texts() {
      return node(
        {
          notes: { order: 1, type: "string", featured: true, multiline: true },
          steps: { order: 2, type: "integer", featured: true },
          words: { order: 3, type: "string", featured: true },
        },
        { a: { type: "image" } },
      );
    }

    it("gives a multi-line widget its stored rows and moves the rows below", () => {
      const n = texts();
      const before = inputOffset(n, "steps");
      n.arrange = toInstance({ x: 0, y: 0, rows: { notes: 6 } }, Arrange);

      const layout = nodeLayout(n);

      expect(layout.widgets.map(({ id, rows }) => [id, rows])).toEqual([
        ["notes", 6],
        ["steps", 1],
        ["words", 1],
      ]);
      expect(inputOffset(n, "steps") - before).toBe(3 * 22);
      expect(layout.height - nodeLayout(texts()).height).toBe(3 * 22);
    });

    it("puts the dragged rows over the stored ones", () => {
      const n = texts();
      n.arrange = toInstance({ x: 0, y: 0, rows: { notes: 6 } }, Arrange);

      const layout = nodeLayout(n, { input: "notes", rows: 4 });

      expect(layout.widgets[0].rows).toBe(4);
    });

    it("holds stored rows to 3–30", () => {
      const rows = [1, 99, 4.4, Number.NaN].map((count) => {
        const n = texts();
        n.arrange = toInstance({ x: 0, y: 0, rows: { notes: count } }, Arrange);
        return nodeLayout(n).widgets[0].rows;
      });

      expect(rows).toEqual([3, 30, 4, 3]);
    });

    it("ignores rows stored for one-line, missing or unfeatured inputs", () => {
      const n = texts();
      n.arrange = toInstance(
        { x: 0, y: 0, rows: { words: 8, gone: 8, steps: 8 } },
        Arrange,
      );

      const layout = nodeLayout(n);

      expect(layout).toEqual(nodeLayout(texts()));
    });

    it("keeps a collapsed node on its title bar whatever rows are stored", () => {
      const n = texts();
      n.arrange = toInstance(
        { x: 0, y: 0, collapsed: true, rows: { notes: 10 } },
        Arrange,
      );

      const layout = nodeLayout(n);

      expect(layout).toEqual({ sockets: [], widgets: [], height: 28 });
      expect(n.arrange.rows).toEqual({ notes: 10 });
    });

    it("snaps a dragged height to whole 22 px rows within 3 to 30", () => {
      const rows = [76, 78, 10, 9999].map(snapRows);

      expect(rows).toEqual([3, 4, 3, 30]);
    });
  });

  it("snaps a dragged width to 20 px within 160 to 640", () => {
    const widths = [229, 231, 90, 999].map((w) => snapWidth(w));

    expect(widths).toEqual([220, 240, 160, 640]);
  });

  it("holds a dragged width to a lower minimum when given one (#857)", () => {
    const widths = [90, 131, 999].map((w) => snapWidth(w, 120));

    expect(widths).toEqual([120, 140, 640]);
  });

  it("lets a toggle, number or preview input go narrower than a text one (#857)", () => {
    const types = ["boolean", "integer", "image", "audio", "string", "json"];

    const widths = types.map(inputMinWidth);

    expect(widths).toEqual([120, 120, 120, 120, 160, 160]);
  });

  it("boxes a node at its corner, its width and its layout's height", () => {
    const wide = node({ steps: { order: 1, type: "integer", featured: true } });
    wide.arrange = toInstance({ x: 40, y: 80, w: 300 }, Arrange);
    const plain = node({});

    const box = nodeBox(wide);
    const fallback = nodeBox(plain);

    expect(box).toEqual({ x: 40, y: 80, w: 300, h: nodeLayout(wide).height });
    expect(nodeTop(wide)).toEqual({ x: 40, y: 80, w: 300 });
    expect(fallback).toEqual({
      x: 0,
      y: 0,
      w: 220,
      h: nodeLayout(plain).height,
    });
  });
});
