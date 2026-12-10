import { PROJECT_A_ID, Plain, promptFlows } from "../fixtures/plain";
import { expect, test } from "./support/test";

/** Bounds of the inline JSON editor, from #526. */
const EDITOR_MIN_HEIGHT = 80;
const EDITOR_MAX_HEIGHT = 300;

const LONG_JSON = JSON.stringify(
  Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`key${i}`, i])),
  null,
  2,
);

function jsonInput(order: number, title: string, value: string): Plain {
  return {
    order,
    title,
    type: "json",
    default: value,
    arrange: { x: 400, y: 400 * order - 400 },
    flows: promptFlows(`input_${order}`),
  };
}

test.beforeEach(async ({ api }) => {
  const pipeline = api.projects.get(PROJECT_A_ID)["pipeline"] as Plain;
  pipeline["inputs"] = {
    ...(pipeline["inputs"] as Plain),
    small: jsonInput(2, "Small payload", "{}"),
    large: jsonInput(3, "Large payload", LONG_JSON),
  };
});

test("grows a canvas JSON editor with its content, within bounds", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const node = (title: string) =>
    page.locator("app-pipeline-input").filter({ hasText: title });
  const small = node("Small payload");
  const large = node("Large payload");
  await expect(large.locator(".monaco-editor")).toBeVisible();

  const innerHeight = (element: HTMLElement) => element.clientHeight;
  const smallHeight = await small
    .locator("ngx-monaco-editor")
    .evaluate(innerHeight);
  const largeHeight = await large
    .locator("ngx-monaco-editor")
    .evaluate(innerHeight);
  const smallWidth = (await small.boundingBox()).width;
  const largeWidth = (await large.boundingBox()).width;

  expect(smallHeight).toBe(EDITOR_MIN_HEIGHT);
  expect(largeHeight).toBe(EDITOR_MAX_HEIGHT);
  expect(largeWidth).toBe(smallWidth);
});

test("shows a parse error for invalid JSON on the canvas", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}`);
  const small = page
    .locator("app-pipeline-input")
    .filter({ hasText: "Small payload" });
  await expect(small.locator(".monaco-editor")).toBeVisible();

  const width = (await small.boundingBox()).width;

  await small.locator(".monaco-editor .view-lines").click();
  await page.keyboard.press("End");
  await page.keyboard.type(",");

  await expect(small.getByRole("alert")).toBeVisible();
  expect((await small.boundingBox()).width).toBe(width);
});
