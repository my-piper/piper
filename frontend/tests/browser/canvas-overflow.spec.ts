import { Page } from "@playwright/test";
import { LAUNCH_ID, launchPlain, PROJECT_A_ID } from "../fixtures/plain";
import { testRuntimeConfig } from "../fixtures/runtime-config";
import { expect, test } from "./support/test";

/** How far the shell's area scrolls beyond its box, in both directions. */
async function mainOverflow(page: Page) {
  return page.locator("main.full-bleed").evaluate((main) => ({
    x: main.scrollWidth - main.clientWidth,
    y: main.scrollHeight - main.clientHeight,
  }));
}

// The hidden drawers park outside the full-bleed area; they must not make it
// scroll (#800).
test.describe("a full-bleed canvas does not scroll", () => {
  test.use({
    runtimeConfig: testRuntimeConfig({ assistant: { active: true } }),
  });

  test.beforeEach(({ api }) => {
    // backend/api/projects/assistant/messages.ts: an empty chat
    api.on("GET", "/api/projects/:_id/assistant/chat", () => ({
      status: 200,
      json: [],
    }));
  });

  test("in the Project editor, with the drawers hidden and open", async ({
    page,
    open,
  }) => {
    await open(`/en/projects/${PROJECT_A_ID}`);
    await expect(page.getByTestId("node-node_one")).toBeVisible();

    const hidden = await mainOverflow(page);
    // the open left drawer covers the toolbar, so it opens last
    await page.getByTestId("assistant-toggle").click();
    await page.getByTestId("add-node").click();
    await expect(page.locator(".drawler.left:not(.hidden)")).toBeVisible();
    await expect(page.locator(".drawler.bottom:not(.hidden)")).toBeVisible();
    const opened = await mainOverflow(page);

    expect(hidden).toEqual({ x: 0, y: 0 });
    expect(opened).toEqual({ x: 0, y: 0 });
  });

  test("on a Launch, with the drawers hidden and the logs open", async ({
    page,
    open,
    api,
  }) => {
    api.launches.set(LAUNCH_ID, launchPlain());
    await open(`/en/launches/${LAUNCH_ID}`);
    await expect(page.getByTestId("node-node_one")).toBeVisible();

    const hidden = await mainOverflow(page);
    await page.getByTestId("launch-logs").click();
    await expect(page.locator(".drawler.right:not(.hidden)")).toBeVisible();
    const opened = await mainOverflow(page);

    expect(hidden).toEqual({ x: 0, y: 0 });
    expect(opened).toEqual({ x: 0, y: 0 });
  });

  test("on the Playground's Scheme tab", async ({ page, open }) => {
    await open(`/en/play/${PROJECT_A_ID}/scheme`);
    await expect(page.getByTestId("node-node_one")).toBeVisible();

    const hidden = await mainOverflow(page);

    expect(hidden).toEqual({ x: 0, y: 0 });
  });
});

test("a full-bleed page taller than the viewport still scrolls", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 1440, height: 320 });
  await open(`/en/projects/${PROJECT_A_ID}/yaml`);
  await expect(page.locator(".monaco-editor")).toBeVisible();
  const main = page.locator("main.full-bleed");

  await main.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));

  await expect
    .poll(() => main.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);
});
