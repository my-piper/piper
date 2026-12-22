import { toInstance, toPlain } from "src/utils/models";
import { Launch } from "src/models/launch";
import { NodeInput } from "src/models/node";
import { Layout, LayoutGroup } from "src/models/pipeline";
import { launch } from "../fixtures/models";
import { mouse, nodeElement, renderEditor } from "../helpers/editor";

/** Debounce chain of ProjectManager.markDirty → PATCH (1000 + 3000 ms). */
const AUTOSAVE = 4000;

type At = { x: number; y: number };

/** A Launch with a group around node_one and a multi-line text in it. */
function shownLaunch(): Launch {
  const shown = launch();
  const node = shown.pipeline.nodes.get("node_one");
  node.inputs.set(
    "notes",
    toInstance(
      {
        order: 9,
        title: "Notes",
        type: "string",
        featured: true,
        multiline: true,
      },
      NodeInput,
    ),
  );
  node.build();
  const { x, y } = node.arrange;
  shown.pipeline.layout ??= toInstance({ left: 0, top: 0, zoom: 1 }, Layout);
  shown.pipeline.layout.groups = new Map([
    [
      "prepare",
      toInstance(
        { title: "Prepare", x: x - 20, y: y - 40, w: 300, h: 200 },
        LayoutGroup,
      ),
    ],
  ]);
  return shown;
}

async function renderLaunch() {
  const shown = shownLaunch();
  const rendered = await renderEditor({ launch: shown });
  const { element, controller, manager } = rendered;
  const find = (id: string) =>
    element.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  /** No edit is pending and none is sent. */
  const expectNothingSaved = async () => {
    expect(manager.status()).toBeNull();
    await vi.advanceTimersByTimeAsync(AUTOSAVE);
    expect(manager.status()).toBeNull();
    expect(controller.match((r) => r.method !== "GET")).toEqual([]);
  };
  return { ...rendered, shown, find, expectNothingSaved };
}

/** Drags a canvas item by (dx, dy), as DragMoveDirective hears it. */
async function dragItem(target: Element, dx: number, dy: number) {
  const { left, top } = target.getBoundingClientRect();
  const from = { x: left + 5, y: top + 5 };
  const to = { x: from.x + dx, y: from.y + dy };
  mouse(target, "mousedown", from);
  await vi.advanceTimersByTimeAsync(100);
  mouse(document, "mousemove", to);
  mouse(document, "mouseup", to);
  await vi.advanceTimersByTimeAsync(100);
}

/** Drags a resize handle or a group's bar. */
function dragHandle(target: Element, to: At) {
  const fire = (type: string, { x, y }: At) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: 0,
        pointerId: 1,
      }),
    );
  fire("pointerdown", { x: 0, y: 0 });
  fire("pointermove", to);
  fire("pointerup", to);
}

function press(target: Element, key: string) {
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
}

describe("Arranging the canvas of a launch (#1085)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("moves a node, an input and an output without saving", async () => {
    const { element, shown, detectChanges, expectNothingSaved } =
      await renderLaunch();
    const { nodes, inputs, outputs } = shown.pipeline;
    const items = [
      nodes.get("node_one"),
      [...inputs.values()][0],
      [...outputs.values()][0],
    ];
    const before = items.map(({ arrange }) => arrange.x);

    await dragItem(nodeElement(element, "node_one"), 50, 0);
    await dragItem(element.querySelector("app-pipeline-input"), 50, 0);
    await dragItem(element.querySelector("app-pipeline-output"), 50, 0);
    detectChanges();

    items.forEach(({ arrange }, i) => {
      expect(Math.abs(arrange.x - before[i] - 50)).toBeLessThanOrEqual(10);
    });
    await expectNothingSaved();
  });

  it("moves all selected items together", async () => {
    const { editor, element, shown, detectChanges, expectNothingSaved } =
      await renderLaunch();
    const { nodes } = shown.pipeline;
    const one = { ...nodes.get("node_one").arrange };
    const two = { ...nodes.get("node_two").arrange };

    press(element, "a");
    detectChanges();
    await dragItem(nodeElement(element, "node_one"), 50, 30);

    const moved = nodes.get("node_one").arrange;
    expect(editor.selection().size).toBeGreaterThan(2);
    expect(moved.x).not.toBe(one.x);
    expect(nodes.get("node_two").arrange).toMatchObject({
      x: two.x + moved.x - one.x,
      y: two.y + moved.y - one.y,
    });
    await expectNothingSaved();
  });

  it("resizes a node, its text, an input and an output without saving", async () => {
    const { element, shown, find, detectChanges, expectNothingSaved } =
      await renderLaunch();
    const { nodes, inputs, outputs } = shown.pipeline;
    const node = nodes.get("node_one");

    dragHandle(find("node-resize-corner"), { x: 100, y: 0 });
    dragHandle(find("widget-resize-notes"), { x: 0, y: 100 });
    dragHandle(find("input-resize-corner"), { x: 100, y: 0 });
    dragHandle(find("output-resize-corner"), { x: 100, y: 0 });
    detectChanges();

    expect(node.arrange.w).toBe(320);
    expect(nodeElement(element, "node_one").style.width).toBe("320px");
    expect(node.arrange.rows["notes"]).toBeGreaterThan(3);
    expect([...inputs.values()][0].arrange.w).toBeGreaterThan(0);
    expect([...outputs.values()][0].arrange.w).toBeGreaterThan(0);
    await expectNothingSaved();
  });

  it("shows a reset width and a collapsed node at once", async () => {
    const { element, find, detectChanges, expectNothingSaved } =
      await renderLaunch();
    const node = nodeElement(element, "node_one");
    dragHandle(find("node-resize-corner"), { x: 100, y: 0 });
    detectChanges();

    find("node-resize-corner").dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true }),
    );
    detectChanges();
    const width = node.style.width;
    node.querySelector<HTMLElement>('[data-testid="node-collapse"]').click();
    detectChanges();
    const collapsed = node.classList.contains("collapsed");
    node.querySelector<HTMLElement>('[data-testid="node-collapse"]').click();
    detectChanges();

    expect(width).toBe("220px");
    expect(collapsed).toBe(true);
    expect(node.classList.contains("collapsed")).toBe(false);
    await expectNothingSaved();
  });

  it("moves a group with its nodes and resizes it without saving", async () => {
    const { shown, find, detectChanges, expectNothingSaved } =
      await renderLaunch();
    const group = shown.pipeline.layout.groups.get("prepare");
    const { x } = group;
    const node = shown.pipeline.nodes.get("node_one");
    const { x: nodeX } = node.arrange;

    dragHandle(find("group-bar-prepare"), { x: 50, y: 0 });
    dragHandle(find("group-resize-prepare"), { x: 40, y: 20 });
    detectChanges();

    expect(group).toMatchObject({ x: x + 50, w: 340, h: 220 });
    expect(node.arrange.x).toBe(nodeX + 50);
    expect(find("group-menu-prepare")).toBeNull();
    await expectNothingSaved();
  });

  it("zooms without marking anything as unsaved", async () => {
    const { element, shown, expectNothingSaved } = await renderLaunch();

    element
      .querySelector(".pane")
      .dispatchEvent(
        new WheelEvent("wheel", { deltaY: -20, ctrlKey: true, bubbles: true }),
      );

    expect(shown.pipeline.layout.zoom).toBe(1.221);
    await expectNothingSaved();
  });

  it("keeps the values, the wires and the graph read-only", async () => {
    const { editor, element, shown, detectChanges, expectNothingSaved } =
      await renderLaunch();
    const before = toPlain(shown.pipeline);
    const request = toPlain(shown.launchRequest);
    const field = element.querySelector<HTMLElement>(
      "app-pipeline-input :is(input, textarea, select, button)",
    );

    press(element, "a");
    press(element, "d");
    press(element, "g");
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Delete", bubbles: true }),
    );
    element
      .querySelector("app-pipeline-input .port")
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    editor.setNodeOutput("node_one", "text", "changed");
    detectChanges();

    expect(field.closest("[inert]")).not.toBeNull();
    expect(editor.flow()).toBeNull();
    expect(document.querySelector("tui-dialog")).toBeNull();
    expect(toPlain(shown.pipeline)).toEqual(before);
    expect(toPlain(shown.launchRequest)).toEqual(request);
    await expectNothingSaved();
  });

  it("opens a node's drawer on a click but not after a drag", async () => {
    const { element, router } = await renderLaunch();
    const head = nodeElement(element, "node_one").querySelector("h2");

    await dragItem(head, 50, 0);
    const dragged = router.url;
    head.click();
    await vi.advanceTimersByTimeAsync(0);

    expect(dragged).not.toContain("nodes/node_one");
    expect(router.url).toContain("nodes/node_one");
  });

  it("says in the shortcuts that moves aren't saved", async () => {
    const { editor, detectChanges } = await renderLaunch();

    editor.shortcutsOpen.set(true);
    detectChanges();
    await vi.advanceTimersByTimeAsync(0);

    const hint = document.querySelector('[data-testid="canvas-hint"]');
    expect(hint.textContent).toContain("aren't saved");
    expect(hint.textContent).not.toContain("Delete");
  });
});
