import { PipelineOutput } from "src/models/pipeline";
import {
  CanvasSelection,
  canvasItem,
  splitKey,
} from "src/utils/canvas-selection";
import { projectA } from "../../fixtures/models";

const box = (x: number, y: number) => ({ x, y, w: 10, h: 10 });

function setup() {
  const { pipeline } = projectA();
  const [one, two] = [...pipeline.nodes.keys()];
  return {
    pipeline,
    one,
    two,
    selection: new CanvasSelection(() => pipeline),
  };
}

describe("CanvasSelection", () => {
  it("toggles items in and out", () => {
    const { selection } = setup();

    selection.toggle("node:a");
    selection.toggle("input:b");
    selection.toggle("node:a");

    expect([...selection.keys()]).toEqual(["input:b"]);
  });

  it("keeps the same keys when the same items are picked again", () => {
    const { selection } = setup();
    selection.select(["node:a", "node:b"]);
    const keys = selection.keys();

    selection.select(["node:b", "node:a"]);

    expect(selection.keys()).toBe(keys);
  });

  it("selects every node, input and output", () => {
    const { selection, pipeline } = setup();
    pipeline.outputs = new Map([["result", new PipelineOutput()]]);

    selection.selectAll();

    expect(selection.keys().size).toBe(
      pipeline.nodes.size + (pipeline.inputs?.size ?? 0) + 1,
    );
    expect(selection.keys().has("output:result")).toBe(true);
  });

  it("adds what the marquee touches to what was picked before it", () => {
    const { selection } = setup();
    const items = [
      { key: "node:in", box: box(5, 5) },
      { key: "node:edge", box: box(20, 0) },
      { key: "node:far", box: box(50, 50) },
    ];
    selection.select(["node:before"]);

    selection.startArea();
    selection.selectArea({ x: 0, y: 0, w: 20, h: 20 }, items);

    expect([...selection.keys()]).toEqual(["node:before", "node:in"]);
  });

  it("lets go of an item the shrinking marquee left", () => {
    const { selection } = setup();
    const items = [{ key: "node:a", box: box(30, 30) }];
    selection.startArea();
    selection.selectArea({ x: 0, y: 0, w: 50, h: 50 }, items);

    selection.selectArea({ x: 0, y: 0, w: 20, h: 20 }, items);

    expect(selection.keys().size).toBe(0);
  });

  it("drops the items an edit deleted and keeps the rest", () => {
    const { selection, pipeline, one, two } = setup();
    selection.select([`node:${one}`, `node:${two}`, "output:gone"]);

    pipeline.nodes.delete(one);
    selection.dropGone();

    expect([...selection.keys()]).toEqual([`node:${two}`]);
  });

  it("lists only the selected nodes that exist", () => {
    const { selection, one } = setup();

    selection.select(["input:a", `node:${one}`, "node:gone"]);

    expect(selection.nodes()).toEqual([one]);
  });
});

describe("selection keys", () => {
  it("keeps the colons of an id", () => {
    expect(splitKey("node:a:b")).toEqual(["node", "a:b"]);
  });

  it("names no item for an unknown kind", () => {
    const { pipeline, one } = setup();

    expect(canvasItem(pipeline, `group:${one}`)).toBeUndefined();
  });
});
