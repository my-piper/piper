import { PROJECT_A_ID, Plain } from "../fixtures/plain";
import { expect, test } from "./support/test";

type Pipeline = { nodes: Record<string, { inputs: Plain; arrange: Plain }> };

test.beforeEach(async ({ api }) => {
  const pipeline = api.projects.get(PROJECT_A_ID)["pipeline"] as Pipeline;
  const node = pipeline.nodes["node_two"];
  // `text` is wired from node_one; `notes` is free; `steps` sits below both.
  node.inputs["text"] = { ...(node.inputs["text"] as Plain), multiline: true };
  node.inputs["notes"] = {
    order: 5,
    title: "Notes",
    type: "string",
    featured: true,
    multiline: true,
  };
  node.inputs["steps"] = {
    order: 6,
    title: "Steps",
    type: "integer",
    featured: true,
  };
});

test("dragging a multi-line widget's bottom edge makes it taller in rows (#670)", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const node = page.locator("app-node").filter({ hasText: "Make JSON" });
  const notes = node.getByTestId("widget-notes");
  const steps = node.getByTestId("widget-steps");
  await expect(notes).toBeVisible();
  const before = {
    notes: (await notes.boundingBox()).height,
    steps: (await steps.boundingBox()).y,
  };
  await expect(node.getByTestId("widget-resize-text")).toHaveCount(1);
  const edge = node.getByTestId("widget-resize-notes");
  const bar = () =>
    edge.evaluate((el) => getComputedStyle(el, "::before").opacity);
  const hidden = await bar();
  // Its bar shows while the node is hovered (#840).
  await node.hover();
  await expect.poll(bar).toBe("1");
  expect(hidden).toBe("0");
  const grip = await edge.boundingBox();
  const x = grip.x + grip.width / 2;
  const y = grip.y + grip.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 66, { steps: 6 });
  const tip = await node.getByTestId("widget-resize-tip-notes").textContent();
  await page.mouse.up();

  expect(tip).toBe("132");
  await expect
    .poll(async () => (await steps.boundingBox()).y - before.steps)
    .toBe(66);
  expect((await notes.boundingBox()).height - before.notes).toBe(66);
  await expect
    .poll(
      () =>
        (api.projects.get(PROJECT_A_ID)["pipeline"] as Pipeline).nodes[
          "node_two"
        ].arrange["rows"],
      { timeout: 10_000 },
    )
    .toEqual({ notes: 6 });
});

test("the node's grip sits below its last widget, covering none of it (#840)", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const node = page.locator("app-node").filter({ hasText: "Make JSON" });
  await expect(node.locator("li.widget").last()).toBeVisible();

  const grip = await node.getByTestId("node-resize-corner").boundingBox();
  const last = await node.locator("li.widget").last().boundingBox();

  expect(grip.y).toBeGreaterThanOrEqual(last.y + last.height);
});
