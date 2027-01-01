import { UI } from "src/consts/ui";
import { Arrange } from "src/models/arrange";
import { PipelineInput, PipelineOutput } from "src/models/pipeline";
import { CanvasLayout } from "src/utils/canvas-layout";
import { GROUP_MIN } from "src/utils/groups";
import { MULTILINE_ROWS } from "src/utils/node-layout";
import { projectA } from "../../fixtures/models";

/** Two nodes, an input and an output at known places; counts emissions. */
function setup() {
  const { pipeline } = projectA();
  const [one, two] = [...pipeline.nodes.keys()];
  pipeline.nodes.get(one).arrange = new Arrange({ x: 100, y: 100 });
  pipeline.nodes.get(two).arrange = new Arrange({ x: 900, y: 500 });
  const input = Object.assign(new PipelineInput(), {
    arrange: new Arrange({ x: 50, y: 60 }),
  });
  const output = Object.assign(new PipelineOutput(), {
    arrange: new Arrange({ x: 1500, y: 60 }),
  });
  pipeline.inputs = new Map([["in", input]]);
  pipeline.outputs = new Map([["out", output]]);
  pipeline.layout = undefined;
  const layout = new CanvasLayout(pipeline);
  const emitted: string[] = [];
  layout.moved.subscribe(() => emitted.push("moved"));
  layout.changed.subscribe(() => emitted.push("changed"));
  const at = (id: string) => {
    const { x, y } = pipeline.nodes.get(id).arrange;
    return { x, y };
  };
  return { pipeline, layout, one, two, input, output, emitted, at };
}

describe("CanvasLayout items", () => {
  it("moves an item and the ones along by the same distance", () => {
    const { layout, one, two, input, emitted, at } = setup();
    const along = [`node:${one}`, `node:${two}`, "input:in", "node:gone"];

    layout.moveItem(`node:${one}`, { x: 110, y: 95 }, along, false);
    layout.moveItem(`node:${one}`, { x: 120, y: 90 }, along, true);

    expect(at(one)).toEqual({ x: 120, y: 90 });
    expect(at(two)).toEqual({ x: 920, y: 490 });
    expect(input.arrange).toMatchObject({ x: 70, y: 50 });
    expect(emitted).toEqual(["moved", "changed"]);
  });

  it("stores a node's default width as no width", () => {
    const { pipeline, layout, one, emitted } = setup();
    const { arrange } = pipeline.nodes.get(one);

    layout.setNodeWidth(one, 400, false);
    const wide = arrange.w;
    layout.setNodeWidth(one, UI.node.width, true);

    expect(wide).toBe(400);
    expect(arrange.w).toBeUndefined();
    expect(emitted).toEqual(["moved", "changed"]);
  });

  it("replaces the rows record and drops the default rows", () => {
    const { pipeline, layout, one } = setup();
    const { arrange } = pipeline.nodes.get(one);
    layout.setNodeRows(one, "text", 8, true);
    const first = arrange.rows;

    layout.setNodeRows(one, "more", 5, true);
    const both = arrange.rows;
    layout.setNodeRows(one, "text", MULTILINE_ROWS.min, true);
    layout.setNodeRows(one, "more", MULTILINE_ROWS.min, true);

    expect(first).toEqual({ text: 8 });
    expect(both).toEqual({ text: 8, more: 5 });
    expect(arrange.rows).toBeUndefined();
  });

  it("keeps a resized input's corner in place through the whole drag", () => {
    const { layout, input } = setup();

    layout.setInputSize("in", { width: 200, height: 90 }, false, {
      x: 10,
      y: 4,
    });
    layout.setInputSize("in", { width: 220, height: 96 }, true, {
      x: 30,
      y: 10,
    });

    expect(input.arrange).toMatchObject({ x: 80, y: 65, w: 220, h: 96 });
  });

  it("starts the next resize from where the last one ended", () => {
    const { layout, input } = setup();
    layout.setInputSize("in", { width: 200, height: 90 }, true, {
      x: 10,
      y: 4,
    });

    layout.setInputSize("in", { width: 210, height: 90 }, true, {
      x: 10,
      y: 0,
    });

    expect(input.arrange).toMatchObject({ x: 70, y: 62 });
  });

  it("gives inputs and outputs back the size of their content", () => {
    const { layout, input, output } = setup();
    layout.setInputSize("in", { width: 200, height: 90 }, true);
    layout.setOutputWidth("out", 300, true);

    layout.setInputSize("in", { width: null, height: null }, true);
    layout.setOutputWidth("out", null, true);

    expect([input.arrange.w, input.arrange.h]).toEqual([undefined, undefined]);
    expect(output.arrange.w).toBeUndefined();
  });

  it("stores neither gray nor expanded", () => {
    const { pipeline, layout, one } = setup();
    const { arrange } = pipeline.nodes.get(one);
    layout.setNodeColor(one, "blue");
    layout.setCollapsed(one, true);
    const set = { color: arrange.color, collapsed: arrange.collapsed };

    layout.setNodeColor(one, "gray");
    layout.setCollapsed(one, false);

    expect(set).toEqual({ color: "blue", collapsed: true });
    expect(arrange.color).toBeUndefined();
    expect(arrange.collapsed).toBeUndefined();
  });

  it("says nothing about items that do not exist", () => {
    const { layout, emitted } = setup();

    layout.moveItem("node:gone", { x: 0, y: 0 }, [], true);
    layout.setNodeWidth("gone", 300, true);
    layout.setNodeRows("gone", "text", 5, true);
    layout.setInputSize("gone", { width: 1, height: 1 }, true);
    layout.setOutputWidth("gone", 1, true);
    layout.setNodeColor("gone", "red");
    layout.setCollapsed("gone", true);

    expect(emitted).toEqual([]);
  });
});

describe("CanvasLayout groups", () => {
  it("wraps nodes in a group that holds them", () => {
    const { pipeline, layout, one, emitted } = setup();

    const id = layout.group([one]);

    expect(pipeline.layout.groups.get(id).title).toBe("Group");
    expect(layout.groupNodes(id)).toEqual([one]);
    expect(emitted).toEqual(["changed"]);
  });

  it("makes no group of no nodes", () => {
    const { pipeline, layout, emitted } = setup();

    const id = layout.group([]);

    expect(id).toBeNull();
    expect(pipeline.layout).toBeUndefined();
    expect(emitted).toEqual([]);
  });

  it("moves with the nodes it held when it was taken", () => {
    const { pipeline, layout, one, two, emitted, at } = setup();
    const id = layout.group([one]);
    const { x, y } = pipeline.layout.groups.get(id);
    emitted.length = 0;

    const drag = layout.dragGroup(id, "move");
    drag.to(700, 300);
    drag.to(20, 10);
    drag.release();

    expect(pipeline.layout.groups.get(id)).toMatchObject({
      x: x + 20,
      y: y + 10,
    });
    expect(at(one)).toEqual({ x: 120, y: 110 });
    expect(at(two)).toEqual({ x: 900, y: 500 });
    expect(emitted).toEqual(["moved", "moved", "changed"]);
  });

  it("resizes the frame alone, down to the smallest group", () => {
    const { pipeline, layout, one, at } = setup();
    const id = layout.group([one]);

    layout.dragGroup(id, "resize").to(-5000, -5000);

    expect(pipeline.layout.groups.get(id)).toMatchObject(GROUP_MIN);
    expect(at(one)).toEqual({ x: 100, y: 100 });
  });

  it("saves nothing when a press did not drag", () => {
    const { layout, one, emitted } = setup();
    const id = layout.group([one]);
    emitted.length = 0;

    layout.dragGroup(id, "move").release();

    expect(emitted).toEqual([]);
  });

  it("fits the frame to the nodes it holds and leaves an empty one", () => {
    const { pipeline, layout, one, emitted } = setup();
    const id = layout.group([one]);
    const group = pipeline.layout.groups.get(id);
    const fitted = { ...group };
    Object.assign(group, { w: group.w + 200, h: group.h + 200 });

    layout.fitGroup(id);
    const after = { ...group };
    Object.assign(group, { x: 5000, y: 5000 });
    emitted.length = 0;
    layout.fitGroup(id);

    expect(after).toEqual(fitted);
    expect(group.x).toBe(5000);
    expect(emitted).toEqual([]);
  });

  it("renames to a trimmed title and ignores a blank or equal one", () => {
    const { pipeline, layout, one, emitted } = setup();
    const id = layout.group([one]);
    emitted.length = 0;

    layout.renameGroup(id, "  Loading ");
    layout.renameGroup(id, "   ");
    layout.renameGroup(id, "Loading");

    expect(pipeline.layout.groups.get(id).title).toBe("Loading");
    expect(emitted).toEqual(["changed"]);
  });

  it("removes the frame once and keeps its nodes", () => {
    const { pipeline, layout, one, emitted } = setup();
    const id = layout.group([one]);
    emitted.length = 0;

    layout.ungroup(id);
    layout.ungroup(id);

    expect(pipeline.layout.groups.has(id)).toBe(false);
    expect(pipeline.nodes.has(one)).toBe(true);
    expect(emitted).toEqual(["changed"]);
  });

  it("stores gray as no color", () => {
    const { pipeline, layout, one } = setup();
    const id = layout.group([one]);
    layout.setGroupColor(id, "red");
    const red = pipeline.layout.groups.get(id).color;

    layout.setGroupColor(id, "gray");

    expect(red).toBe("red");
    expect(pipeline.layout.groups.get(id).color).toBeUndefined();
  });
});
