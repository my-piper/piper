import { Locator, Page } from "@playwright/test";
import {
  Plain,
  PROJECT_A_ID,
  smallGraphWithJsonTransformer,
  USER_IDS,
} from "../fixtures/plain";
import { testRuntimeConfig } from "../fixtures/runtime-config";
import { expect, expectSaved, test } from "./support/test";

type Graph = {
  layout: { zoom: number };
  nodes: Record<string, { arrange: { x: number; y: number } }>;
  flows: Record<string, Plain>;
};

function storedPipeline(api: { projects: Map<string, Plain> }): Graph {
  return api.projects.get(PROJECT_A_ID)["pipeline"] as unknown as Graph;
}

/** Drags a canvas node by its title, waiting for DragMoveDirective's move mode. */
async function dragNode(page: Page, node: Locator, dx: number, dy: number) {
  const title = await node.locator("h2").boundingBox();
  await dragItem(
    page,
    node,
    [title.x + 20, title.y + title.height / 2],
    dx,
    dy,
  );
}

/** Drags a canvas item (node, input, output) from a screen point. */
async function dragItem(
  page: Page,
  item: Locator,
  [x, y]: readonly [number, number],
  dx: number,
  dy: number,
) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await expect(item).toHaveAttribute("data-mode", "move");
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
  await expect(item).toHaveAttribute("data-mode", "default");
}

async function center(locator: Locator) {
  const box = await locator.boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
}

test("adds, connects and moves nodes, edits an input and keeps it after reload", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeOne = page.getByTestId("node-node_one");
  const nodeTwo = page.getByTestId("node-node_two");
  await expect(nodeOne).toBeVisible();

  // Add: drag a catalog card from the drawer onto the canvas. The catalog's
  // only group opens by itself.
  await page.getByTestId("add-node").click();
  const card = page
    .locator("app-select-node .node")
    .filter({ hasText: "Uppercase" });
  await expect(card).toBeVisible();
  const pane = await page.locator(".pane").boundingBox();
  const cardBox = await card.boundingBox();
  const grab = cardBox;
  await page.mouse.move(grab.x + 5, grab.y + 5);
  await page.mouse.down();
  await page.mouse.move(pane.x + 700, pane.y + 400, { steps: 10 });
  await page.mouse.up();
  const added = page.locator('[data-testid^="node-uppercase_"]');
  await expect(added).toBeVisible();

  // Connect: node_one "Text" output → new node "Loud input".
  await page.mouse.move(
    ...(await center(nodeOne.getByTestId("output-port-text"))),
  );
  await page.mouse.down();
  const target = await center(added.getByTestId("input-port-text"));
  await page.mouse.move(target[0], target[1], { steps: 8 });
  await page.mouse.up();

  // Move: node_two by +100/+60 screen px at zoom 1.
  await dragNode(page, nodeTwo, 100, 60);

  // Edit: node_one temperature through the inputs drawer.
  await nodeOne.locator("h2").click();
  const temperature = page
    .locator(".drawler.right .input")
    .filter({ hasText: "Temperature" })
    .locator("input");
  await temperature.fill("0.8");
  await expectSaved(page);

  const saved = storedPipeline(api);
  const addedId = Object.keys(saved.nodes).find((k) =>
    k.startsWith("uppercase_"),
  );
  const flows = Object.values(saved.flows);
  expect(addedId).toBeDefined();
  // DragCloneDirective drops the clone's top-left corner, converted into
  // pane content coordinates (zoom 1).
  const drop = saved.nodes[addedId].arrange;
  expect(drop.x).toBeCloseTo(700 - (grab.x + 5 - cardBox.x), 0);
  expect(drop.y).toBeCloseTo(400 - (grab.y + 5 - cardBox.y), 0);
  expect(flows).toContainEqual({
    from: "node_one",
    output: "text",
    to: addedId,
    input: "text",
  });
  expect(saved.nodes["node_two"].arrange).toEqual({ x: 660, y: 100 });
  const request = api.projects.get(PROJECT_A_ID)["launchRequest"] as {
    nodes: Record<string, { inputs: Record<string, unknown> }>;
  };
  expect(request.nodes["node_one"].inputs["temperature"]).toBe(0.8);

  await page.reload();

  await expect(page.getByTestId(`node-${addedId}`)).toHaveCSS(
    "left",
    `${drop.x}px`,
  );
  await expect(nodeTwo).toHaveCSS("left", "660px");
  await expect(nodeTwo).toHaveCSS("top", "100px");
  // The inputs drawer is part of the URL, so it is restored by the reload.
  await expect(page).toHaveURL(/\(right:nodes\/node_one\)$/);
  await expect(temperature).toHaveValue("0.8");
});

test("drags a node by canvas distance while zoomed", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeTwo = page.getByTestId("node-node_two");
  await expect(nodeTwo).toBeVisible();

  // The toolbar zooms out by one step: 1 / 1.2 ≈ 0.833.
  await page.getByTestId("zoom-out").click();
  await expect(page.getByTestId("zoom-reset")).toHaveText("83%");
  await expect(page.locator(".pane")).toHaveCSS(
    "transform",
    "matrix(0.833, 0, 0, 0.833, 0, 0)",
  );
  await dragNode(page, nodeTwo, 100, 50);
  await expectSaved(page);

  const saved = storedPipeline(api);
  expect(saved.layout.zoom).toBe(0.833);
  // 100 × 50 screen px at zoom 0.833 is 120 × 60 canvas px from (560, 40).
  expect(saved.nodes["node_two"].arrange).toEqual({ x: 680, y: 100 });
});

test("pans by dragging the empty canvas and fits the pipeline", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeOne = page.getByTestId("node-node_one");
  await nodeOne.locator("h2").click();
  await expect(page).toHaveURL(/\(right:nodes\/node_one\)$/);
  const canvas = page.locator(".nodes");
  const box = await canvas.boundingBox();
  const [x, y] = [box.x + 300, box.y + box.height - 150];

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 200, y - 120, { steps: 8 });
  await page.mouse.up();
  await expectSaved(page);

  const scroll = await canvas.evaluate((e) => [e.scrollLeft, e.scrollTop]);
  expect(scroll).toEqual([200, 120]);
  expect(storedPipeline(api).layout).toEqual(
    expect.objectContaining({ left: 200, top: 120 }),
  );
  // The click that ends a pan does not close the open drawer.
  await expect(page).toHaveURL(/\(right:nodes\/node_one\)$/);

  await page.getByTestId("zoom-fit").click();
  await expect(nodeOne).toBeInViewport();
  await expect(page.getByTestId("node-node_two")).toBeInViewport();
});

test("selects nodes with a Shift marquee and toggles them with Shift + click", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeOne = page.getByTestId("node-node_one");
  const nodeTwo = page.getByTestId("node-node_two");
  await expect(nodeOne).toBeVisible();
  const [one, two] = [await nodeOne.boundingBox(), await nodeTwo.boundingBox()];
  const start = [
    Math.min(one.x, two.x) - 20,
    Math.min(one.y, two.y) - 20,
  ] as const;
  const end = [
    Math.max(one.x + one.width, two.x + two.width) + 20,
    Math.max(one.y + one.height, two.y + two.height) + 20,
  ] as const;

  await page.keyboard.down("Shift");
  await page.mouse.move(...start);
  await page.mouse.down();
  await page.mouse.move(...end, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Shift");

  await expect(nodeOne).toHaveClass(/picked/);
  await expect(nodeTwo).toHaveClass(/picked/);

  await nodeOne.locator("h2").click({ modifiers: ["Shift"] });

  await expect(nodeOne).not.toHaveClass(/picked/);
  await expect(nodeTwo).toHaveClass(/picked/);
});

test("picks pipeline outputs with nodes and moves them together", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeTwo = page.getByTestId("node-node_two");
  const output = page.locator(".output").filter({ hasText: "Result" });
  await expect(nodeTwo).toBeVisible();
  const [node, result] = [
    await nodeTwo.boundingBox(),
    await output.boundingBox(),
  ];

  await page.keyboard.down("Shift");
  await page.mouse.move(node.x - 20, result.y + 2);
  await page.mouse.down();
  await page.mouse.move(
    result.x + result.width + 20,
    node.y + node.height + 20,
    { steps: 8 },
  );
  await page.mouse.up();
  await page.keyboard.up("Shift");

  await expect(nodeTwo).toHaveClass(/picked/);
  await expect(output).toHaveClass(/picked/);

  await dragNode(page, nodeTwo, 100, 60);
  await expectSaved(page);

  const saved = storedPipeline(api) as Graph & {
    outputs: Record<string, { arrange: { x: number; y: number } }>;
  };
  expect(saved.nodes["node_two"].arrange).toEqual({ x: 660, y: 100 });
  expect(saved.outputs["result"].arrange).toEqual({ x: 1000, y: 100 });
});

/** What the pointer hits at a screen point: a node's id, "flow" or "other". */
async function hitAt(page: Page, [x, y]: readonly [number, number]) {
  return page.evaluate(
    ([px, py]) => {
      const hit = document.elementFromPoint(px, py);
      const node = hit?.closest<HTMLElement>("[data-node]");
      if (node) {
        return node.dataset["node"];
      }
      return hit?.closest(".flow") ? "flow" : "other";
    },
    [x, y],
  );
}

test("hides a flow midpoint and its delete button behind a node", async ({
  page,
  open,
  api,
}) => {
  api.projects.get(PROJECT_A_ID)["pipeline"] = smallGraphWithJsonTransformer();
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeOne = page.getByTestId("node-node_one");
  const midpoint = page
    .locator(".pane > .flow")
    .filter({ has: page.locator("app-edit-flow-transformer") });
  await expect(midpoint).toBeVisible();
  const remove = await center(midpoint.locator(".delete"));
  const transformer = await center(
    midpoint.locator("app-edit-flow-transformer"),
  );
  expect(await hitAt(page, remove)).toBe("flow");
  const [node, flow] = [await center(nodeOne), await center(midpoint)];

  await dragNode(page, nodeOne, flow[0] - node[0], flow[1] - node[1]);
  await page.mouse.move(...remove);

  expect(await hitAt(page, remove)).toBe("node_one");
  expect(await hitAt(page, transformer)).toBe("node_one");
  await expect(midpoint).toHaveCSS("opacity", "0.5");
});

test("shows every flow's delete button muted and in full on hover", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const midpoints = page.locator(".pane > .flow");
  await expect(midpoints).not.toHaveCount(0);

  for (const midpoint of await midpoints.all()) {
    await expect(midpoint).toHaveCSS("opacity", "0.5");
    await expect(midpoint.locator(".delete")).toHaveCSS("opacity", "1");
  }
  const first = midpoints.first();
  await first.hover();

  await expect(first).toHaveCSS("opacity", "1");
});

test("selects everything with Ctrl + A and deletes it with Delete after one confirmation", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeOne = page.getByTestId("node-node_one");
  const nodeTwo = page.getByTestId("node-node_two");
  await expect(nodeOne).toBeVisible();

  await page.keyboard.press("ControlOrMeta+a");
  await expect(nodeOne).toHaveClass(/picked/);
  await expect(nodeTwo).toHaveClass(/picked/);
  await page.keyboard.press("Delete");
  const dialog = page.locator("tui-dialog");
  await expect(dialog).toContainText("selected items");
  await dialog.getByRole("button", { name: "Delete" }).click();

  await expect(nodeOne).toHaveCount(0);
  await expect(nodeTwo).toHaveCount(0);
  await expectSaved(page);
  expect(Object.keys(storedPipeline(api).nodes)).toEqual([]);
});

test("lists the shortcuts with ? and ignores keys typed into a field", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeOne = page.getByTestId("node-node_one");
  await expect(nodeOne).toBeVisible();

  await page.keyboard.press("?");
  const dialog = page.locator("tui-dialog");
  await expect(dialog).toContainText("Keyboard shortcuts");
  await expect(dialog).toContainText("Ctrl/⌘ + Enter");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  await nodeOne.locator("h2").click();
  const field = page.locator(".drawler.right input").first();
  await field.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");

  await expect(page.locator("tui-dialog")).toHaveCount(0);
  await expect(nodeOne).toBeVisible();
});

test("adds a node from search on double-click and connects one to a dropped wire", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeOne = page.getByTestId("node-node_one");
  await expect(nodeOne).toBeVisible();
  const view = await page.locator(".nodes").boundingBox();
  const added = page.locator('[data-testid^="node-uppercase_"]');
  const wires = page.locator(".pane > svg path:not(.param):not(.pending)");
  const wiresBefore = await wires.count();

  await page.mouse.dblclick(view.x + 600, view.y + 400);
  const field = page.getByTestId("node-search-field");
  await expect(field).toBeFocused();
  await field.fill("upp");
  await page.keyboard.press("Enter");
  await expect(added).toHaveCount(1);
  await expect(field).toHaveCount(0);

  await page.mouse.move(
    ...(await center(nodeOne.getByTestId("output-port-text"))),
  );
  await page.mouse.down();
  await page.mouse.move(view.x + 300, view.y + 550, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("node-search-accepts")).toContainText("string");
  // Listed under Recent and under its category.
  await expect(page.getByTestId("node-search-uppercase").first()).toBeVisible();
  await page.keyboard.press("Enter");

  await expect(added).toHaveCount(2);
  await expect(wires).toHaveCount(wiresBefore + 1);
});

test("adds the user's Deploy from search as a node and wires it", async ({
  page,
  api,
  open,
}) => {
  api.deployNodes = [
    {
      prefix: USER_IDS.owner,
      slug: "summarizer",
      title: "Summarizer",
      deployedAt: "2026-01-01T00:00:00.000Z",
      inputs: { text: { title: "Text", type: "string" } },
      outputs: { summary: { title: "Summary", type: "string" } },
    },
  ];
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeOne = page.getByTestId("node-node_one");
  await expect(nodeOne).toBeVisible();
  const view = await page.locator(".nodes").boundingBox();
  const added = page.locator('[data-testid^="node-deploy_summarizer_"]');
  const wires = page.locator(".pane > svg path:not(.param):not(.pending)");
  const wiresBefore = await wires.count();

  await page.mouse.dblclick(view.x + 600, view.y + 400);
  await page.getByTestId("node-search-field").fill("summ");
  await page.keyboard.press("Enter");
  await expect(added).toHaveCount(1);
  await expect(added.getByTestId("deploy-refresh")).toBeVisible();
  await page.mouse.move(
    ...(await center(nodeOne.getByTestId("output-port-text"))),
  );
  await page.mouse.down();
  await page.mouse.move(
    ...(await center(added.getByTestId("input-port-text"))),
    {
      steps: 8,
    },
  );
  await page.mouse.up();
  await expectSaved(page);

  await expect(wires).toHaveCount(wiresBefore + 1);
  const stored = Object.values(
    storedPipeline(api).nodes as unknown as Record<string, Plain>,
  ).find((node) => node["source"] === "deploy");
  expect(stored).toMatchObject({
    deploy: { prefix: USER_IDS.owner, slug: "summarizer" },
    inputs: { text: { type: "string", featured: true } },
  });
});

test("copies nodes with their flow, pastes them at the pointer and duplicates them", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const nodeOne = page.getByTestId("node-node_one");
  await expect(nodeOne).toBeVisible();
  const nodes = page.locator('.pane > .node[data-testid^="node-"]');
  const wires = page.locator(".pane > svg path:not(.param):not(.pending)");
  const [nodesBefore, wiresBefore] = [await nodes.count(), await wires.count()];
  const view = await page.locator(".nodes").boundingBox();

  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  await page.mouse.move(view.x + 300, view.y + 450);
  await page.keyboard.press("ControlOrMeta+v");

  await expect(nodes).toHaveCount(nodesBefore + 2);
  await expect(wires).toHaveCount(wiresBefore + 1);
  // The copies are selected; the left one sits at the pointer.
  const picked = page.locator(".pane > .node.picked");
  await expect(picked).toHaveCount(2);
  const first = await picked.first().boundingBox();
  expect(first.x).toBeCloseTo(view.x + 300, -1);
  expect(first.y).toBeCloseTo(view.y + 450, -1);

  await page.keyboard.press("ControlOrMeta+d");

  await expect(nodes).toHaveCount(nodesBefore + 4);
  await expect(wires).toHaveCount(wiresBefore + 2);
});

test("adds a Node pasted as YAML, validated without eval under the CSP", async ({
  page,
  context,
  open,
  api,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(`/en/projects/${PROJECT_A_ID}`);
  await expect(page.getByTestId("node-node_one")).toBeVisible();
  const nodes = page.locator('.pane > .node[data-testid^="node-"]');
  const before = await nodes.count();
  const yaml = [
    "_id: pasted",
    "title: Pasted",
    "arrange: { x: 0, y: 0 }",
    "inputs: {}",
    "outputs: {}",
  ].join("\n");
  await page.evaluate((text) => navigator.clipboard.writeText(text), yaml);
  const view = await page.locator(".nodes").boundingBox();

  await page.mouse.move(view.x + 300, view.y + 450);
  await page.keyboard.press("ControlOrMeta+v");

  await expect(nodes).toHaveCount(before + 1);
  await expectSaved(page);
  const stored = Object.values(
    storedPipeline(api).nodes as unknown as Record<string, Plain>,
  ).map((node) => node["title"]);
  expect(stored).toContain("Pasted");
});

test("resizes a node by dragging its right edge without moving it", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const node = page.getByTestId("node-node_one");
  const card = node.locator("app-node");
  await expect(card).toBeVisible();
  const before = await card.boundingBox();
  const edge = await node.getByTestId("node-resize").boundingBox();

  // Low on the edge, clear of the output sockets that sit above it.
  const grab = { x: edge.x + edge.width / 2, y: edge.y + edge.height - 4 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 100, grab.y, { steps: 6 });
  await expect(node.getByTestId("node-resize-tip")).toHaveText("320");
  // The node follows the edge while it is dragged, not only on release.
  expect((await card.boundingBox()).width).toBeCloseTo(320, 0);
  await page.mouse.up();

  await expect(node.getByTestId("node-resize-tip")).toHaveCount(0);
  const after = await card.boundingBox();
  expect(after.width).toBeCloseTo(320, 0);
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
});

test("resizes a node by its bottom-right grip, shown on hover (#840)", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const node = page.getByTestId("node-node_one");
  const card = node.locator("app-node");
  const grip = node.getByTestId("node-resize-corner");
  await expect(card).toBeVisible();
  await expect(grip).toHaveCSS("opacity", "0");
  await card.hover();
  await expect(grip).toHaveCSS("opacity", "1");
  const bar = await node
    .getByTestId("node-resize")
    .evaluate((el) => getComputedStyle(el, "::before").opacity);
  const before = await card.boundingBox();
  const box = await grip.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 100, y + 40, { steps: 6 });
  await expect(node.getByTestId("node-resize-tip")).toHaveText("320");
  await page.mouse.up();

  expect(bar).toBe("1");
  const after = await card.boundingBox();
  expect(after.width).toBeCloseTo(320, 0);
  expect(after.height).toBeCloseTo(before.height, 0);
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
});

test("resizes a pipeline output by its bottom-right grip, shown on hover (#844)", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const output = page.locator('[data-pick="output:result"]');
  const card = output.locator("app-pipeline-output");
  const grip = output.getByTestId("output-resize-corner");
  const edge = output.getByTestId("output-resize");
  await expect(card).toBeVisible();
  const hidden = await Promise.all([
    grip.evaluate((el) => getComputedStyle(el).opacity),
    edge.evaluate((el) => getComputedStyle(el, "::before").opacity),
  ]);
  await card.hover();
  await expect(grip).toHaveCSS("opacity", "1");
  const bar = await edge.evaluate(
    (el) => getComputedStyle(el, "::before").opacity,
  );
  const before = await card.boundingBox();
  const box = await grip.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const savedWidth = () =>
    (
      storedPipeline(api) as unknown as {
        outputs: Record<string, { arrange: { w?: number } }>;
      }
    ).outputs["result"].arrange.w;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 100, y + 40, { steps: 6 });
  await expect(output.getByTestId("output-resize-tip")).toBeVisible();
  await page.mouse.up();

  expect(hidden).toEqual(["0", "0"]);
  expect(bar).toBe("1");
  await expect.poll(savedWidth).toBeGreaterThan(before.width);
  const after = await card.boundingBox();
  expect(after.width).toBeCloseTo(await savedWidth(), 0);
  expect(after.height).toBeCloseTo(before.height, 0);
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
});

test("resizes a pipeline input by its left edge, keeping its port in place", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const wrapper = page.locator('[data-pick="input:topic"]');
  const input = wrapper.locator("app-pipeline-input");
  await expect(input).toBeVisible();
  // The input starts under the side bar: bring its left edge into view,
  // grabbing the visible strip left of the port and its resize grip, below
  // the field.
  const start = await input.boundingBox();
  const grip = [
    start.x + start.width - 20,
    start.y + start.height - 4,
  ] as const;
  await dragItem(page, wrapper, grip, 700, 100);
  await expectSaved(page);
  const port = input.locator(".port");
  const portBefore = await port.boundingBox();
  const edge = await input.getByTestId("input-resize").boundingBox();
  const savedWidth = () =>
    (
      storedPipeline(api) as unknown as {
        inputs: Record<string, { arrange: { w?: number } }>;
      }
    ).inputs["topic"].arrange.w;

  // Widen it to the maximum by dragging the left edge further left.
  const grab = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x - 450, grab.y, { steps: 8 });
  await expect(input.getByTestId("input-resize-tip")).toHaveText("640");
  await page.mouse.up();

  await expect(input.getByTestId("input-resize-tip")).toHaveCount(0);
  await expect.poll(savedWidth).toBe(640);
  expect((await input.boundingBox()).width).toBeCloseTo(640, 0);
  const portAfter = await port.boundingBox();
  expect(portAfter.x).toBeCloseTo(portBefore.x, 0);
  expect(portAfter.y).toBeCloseTo(portBefore.y, 0);

  await input.getByTestId("input-resize").dblclick();

  await expect.poll(savedWidth).toBeUndefined();
  expect((await input.boundingBox()).width).toBeLessThan(640);
});

test("groups the selected nodes and moves them together by the frame's bar", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const one = page.getByTestId("node-node_one").locator("app-node");
  await expect(one).toBeVisible();

  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+g");
  const frame = page.locator(".pane > .group");
  await expect(frame).toHaveCount(1);
  await expect(frame.locator(".group-count")).toHaveText("2 nodes");

  const before = await one.boundingBox();
  const bar = await frame.locator(".group-bar").boundingBox();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    bar.x + bar.width / 2 + 80,
    bar.y + bar.height / 2 + 60,
    {
      steps: 6,
    },
  );
  await page.mouse.up();

  const after = await one.boundingBox();
  expect(after.x - before.x).toBeCloseTo(80, 0);
  expect(after.y - before.y).toBeCloseTo(60, 0);
  await expect(frame.locator(".group-count")).toHaveText("2 nodes");
});

test("moves the view from the minimap and hides it from the zoom toolbar", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const map = page.getByTestId("minimap");
  await expect(map).toBeVisible();
  const scroller = page.locator("app-edit-pipeline-visual > .nodes");
  const before = await scroller.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  const box = await map.boundingBox();

  await page.mouse.click(box.x + box.width - 4, box.y + box.height - 4);

  const after = await scroller.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  expect(after[0] + after[1]).toBeGreaterThan(before[0] + before[1]);

  await page.getByTestId("minimap-toggle").click();
  await expect(map).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("node-node_one")).toBeVisible();
  await expect(page.getByTestId("minimap")).toHaveCount(0);
});

test.describe("with the AI assistant on", () => {
  test.use({
    runtimeConfig: testRuntimeConfig({ assistant: { active: true } }),
  });

  test("Esc closes the drawers one at a time, the most recently opened first", async ({
    page,
    api,
    open,
  }) => {
    // backend/api/projects/assistant/messages.ts: an empty chat
    api.on("GET", "/api/projects/:_id/assistant/chat", () => ({
      status: 200,
      json: [],
    }));
    await open(`/en/projects/${PROJECT_A_ID}/(right:nodes/node_one)`);
    const right = page.locator(".drawler.right:not(.hidden)");
    const bottom = page.locator(".drawler.bottom:not(.hidden)");
    await expect(right).toBeVisible();
    await page.getByTestId("assistant-toggle").click();
    await expect(bottom).toBeVisible();
    await page.locator(".pane").click({ position: { x: 5, y: 5 } });

    await page.keyboard.press("Escape");

    await expect(bottom).toHaveCount(0);
    await expect(right).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(right).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_A_ID}$`));
  });
});
