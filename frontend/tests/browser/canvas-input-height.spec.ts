import { PROJECT_A_ID, Plain, promptFlows } from "../fixtures/plain";
import { expect, test } from "./support/test";

const LONG_TEXT = Array.from(
  { length: 60 },
  (_, i) => `Line ${i} of the instruction`,
).join("\n");

function textInput(order: number, title: string, arrange: Plain): Plain {
  return {
    order,
    title,
    type: "string",
    multiline: true,
    default: LONG_TEXT,
    arrange,
    flows: promptFlows(`input_${order}`),
  };
}

test.beforeEach(async ({ api }) => {
  const pipeline = api.projects.get(PROJECT_A_ID)["pipeline"] as Plain;
  pipeline["inputs"] = {
    ...(pipeline["inputs"] as Plain),
    sized: textInput(2, "Sized instruction", { x: 0, y: 260, w: 400, h: 400 }),
    plain: textInput(3, "Plain instruction", { x: 480, y: 260 }),
  };
});

test("a sized multiline input fills its height and scrolls the rest (#669)", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const node = (title: string) =>
    page.locator("app-pipeline-input").filter({ hasText: title });
  const sized = node("Sized instruction");
  const plain = node("Plain instruction");
  await expect(sized.locator("textarea")).toBeVisible();

  const field = await sized
    .locator("tui-textfield")
    .evaluate((element: HTMLElement) => element.offsetHeight);
  const textarea = await sized
    .locator("textarea")
    .evaluate((element: HTMLElement) => ({
      height: element.clientHeight,
      scrolls: element.scrollHeight > element.clientHeight,
    }));
  const plainField = await plain
    .locator("tui-textfield")
    .evaluate((element: HTMLElement) => element.offsetHeight);

  expect(field).toBe(400);
  expect(textarea.height).toBeGreaterThan(300);
  expect(textarea.scrolls).toBe(true);
  expect(plainField).toBeLessThan(400);
});

test("dragging the grip of a multiline input sets its size from the top-left (#669, #839)", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const plain = page
    .locator("app-pipeline-input")
    .filter({ hasText: "Plain instruction" });
  await expect(plain.locator("textarea")).toBeVisible();
  const before = await plain
    .locator("tui-textfield")
    .evaluate((element: HTMLElement) => element.offsetHeight);
  const grip = plain.locator(".resize-corner");
  await expect(grip).toHaveCSS("opacity", "0");
  await plain.locator(".title").hover();
  await expect(grip).toHaveCSS("opacity", "1");
  const corner = await grip.boundingBox();
  const start = await plain.boundingBox();
  const x = corner.x + corner.width / 2;
  const y = corner.y + corner.height / 2;

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 100, y + 100, { steps: 5 });
  await page.mouse.up();

  const after = await plain
    .locator("tui-textfield")
    .evaluate((element: HTMLElement) => element.offsetHeight);
  const end = await plain.boundingBox();
  expect(after).toBeGreaterThan(before + 60);
  // The grip grows the box right and down; its top-left corner stays (#839).
  expect(end.width).toBeGreaterThan(start.width + 60);
  expect(end.x).toBeCloseTo(start.x, 0);
  expect(end.y).toBeCloseTo(start.y, 0);
});
