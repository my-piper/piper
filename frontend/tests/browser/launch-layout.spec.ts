import { LAUNCH_ID, launchPlain } from "../fixtures/plain";
import { expect, test } from "./support/test";

/** Height of the top bar (docs/design.md) above every framed page. */
const HEADER = 40;

test("keeps the launch canvas visible and fills the viewport below the header after resizing", async ({
  page,
  open,
  api,
}) => {
  api.launches.set(LAUNCH_ID, launchPlain());

  await open(`/launches/${LAUNCH_ID}`);

  const canvas = page.locator("app-edit-pipeline-visual > .nodes");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveCSS("height", `${900 - HEADER}px`);
  await expect(page.getByTestId("node-node_one")).toBeInViewport();

  await page.setViewportSize({ width: 1024, height: 600 });

  await expect(canvas).toHaveCSS("height", `${600 - HEADER}px`);
  await expect(page.getByTestId("node-node_one")).toBeInViewport();
});

test("rearranges the launch canvas for the reader only", async ({
  page,
  open,
  api,
}) => {
  const launch = launchPlain();
  // clear of the launch's info card in the top left corner
  const { nodes, inputs } = launch.pipeline as Record<
    "nodes" | "inputs",
    Record<string, { arrange: { x: number; y: number } }>
  >;
  nodes["node_one"].arrange = { x: 700, y: 400 };
  Object.values(inputs)[0].arrange = { x: 600, y: 500 };
  api.launches.set(LAUNCH_ID, launch);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["PATCH", "PUT", "DELETE"].includes(request.method())) {
      writes.push(request.url());
    }
  });
  await open(`/launches/${LAUNCH_ID}`);
  const node = page.getByTestId("node-node_one");
  const input = page.locator("app-pipeline-input").first();
  const drag = async (from: { x: number; y: number }, dx: number) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    // DragMoveDirective starts a drag 100 ms after the press
    await page.waitForTimeout(150);
    await page.mouse.move(from.x + dx, from.y, { steps: 5 });
    await page.mouse.up();
  };
  const nodeBefore = await node.boundingBox();
  const inputBefore = await input.boundingBox();

  await drag({ x: nodeBefore.x + 60, y: nodeBefore.y + 12 }, 100);
  // over the value's field: it moves the input and takes no focus
  await drag(
    {
      x: inputBefore.x + inputBefore.width / 2,
      y: inputBefore.y + inputBefore.height - 15,
    },
    60,
  );
  const typed = await input.evaluate((e) => e.contains(document.activeElement));
  await node.hover();
  await page.screenshot({ path: test.info().outputPath("arranged.png") });

  expect(
    Math.abs((await node.boundingBox()).x - nodeBefore.x - 100),
  ).toBeLessThanOrEqual(10);
  expect(
    Math.abs((await input.boundingBox()).x - inputBefore.x - 60),
  ).toBeLessThanOrEqual(10);
  expect(typed).toBe(false);
  await expect(node.getByTestId("node-resize-corner")).toBeVisible();

  await page.reload();

  await expect
    .poll(async () => (await node.boundingBox())?.x)
    .toBe(nodeBefore.x);
  expect(writes).toEqual([]);
});
