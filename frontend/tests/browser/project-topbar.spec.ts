import type { Page } from "@playwright/test";
import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// The Project's top bar (#1080): the tabs that don't fit collapse into a menu
// under "⋯", the project's own actions sit in a menu beside its name.

const NAMES = [
  "Canvas",
  "Launches",
  "Errors",
  "Deploy",
  "Tests",
  "Environment",
  "Stats",
  "YAML",
  "Artefacts",
  "Assets",
  "Design",
];

const tabs = (page: Page) =>
  page.getByTestId("project-sections").getByRole("link");
const more = (page: Page) => page.getByTestId("more-sections");
const options = (page: Page) =>
  page.getByTestId("more-sections-menu").getByRole("option");

/** The first word of each: its name without the badge's count. */
const names = async (links: ReturnType<typeof tabs>) =>
  (await links.allInnerTexts()).map((text) => text.trim().split(/\s/)[0]);

/** Nothing in the bar is cut off or drawn over its neighbour. */
async function expectNoOverflow(page: Page) {
  const problems = await page.evaluate(() => {
    const parts = [
      "project-crumbs",
      "project-sections",
      "project-save-status",
      "project-open-app",
      "app-topbar-actions",
    ].flatMap((id) => {
      // only the canvas adds actions; a phone hides some parts
      const box = document
        .querySelector(`[data-testid=${id}]`)
        ?.getBoundingClientRect();
      return box?.width > 0 ? [{ id, left: box.left, right: box.right }] : [];
    });
    const overlaps = parts
      .slice(1)
      .filter(({ left }, i) => left < parts[i].right - 1)
      .map(({ id }) => id);
    const bar = document.querySelector("[data-testid=app-topbar]");
    return bar.scrollWidth > bar.clientWidth
      ? [...overlaps, "app-topbar"]
      : overlaps;
  });
  expect(problems).toEqual([]);
}

// eleven tabs: beside the canvas's actions they need more than 1440px
test("shows every tab at 1680px", async ({ page, open }) => {
  await page.setViewportSize({ width: 1680, height: 800 });
  await open(`/projects/${PROJECT_A_ID}`);

  await expect(tabs(page)).toHaveCount(NAMES.length);

  expect(await names(tabs(page))).toEqual(NAMES);
  await expect(more(page)).toHaveCount(0);
  await expectNoOverflow(page);
});

test("collapses the last tabs at 1024px and opens one from the menu", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await open(`/projects/${PROJECT_A_ID}`);
  await expect(more(page)).toBeVisible();
  const shown = await names(tabs(page));

  await more(page).click();
  const collapsed = await names(options(page));
  await options(page).filter({ hasText: "Design" }).click();

  expect([...shown, ...collapsed]).toEqual(NAMES);
  expect(shown.length).toBeGreaterThan(2);
  await expect(page).toHaveURL(/\/design$/);
  await expect(options(page)).toHaveCount(0);
  await expect(more(page)).toHaveText("Design");
  await expect(more(page)).toHaveClass(/_active/);
  await expect(tabs(page).and(page.locator("._active"))).toHaveCount(0);
  await expectNoOverflow(page);
});

test("follows the window's width", async ({ page, open }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await open(`/projects/${PROJECT_A_ID}/yaml`);
  await expect(more(page)).toHaveCount(0);

  await page.setViewportSize({ width: 900, height: 800 });
  await expect(more(page)).toHaveText("YAML");

  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(more(page)).toHaveCount(0);
  await expect(page.locator("a[tuiTab]._active")).toHaveText(/YAML/);
});

test("names the open section on a phone and lists them all", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await open(`/projects/${PROJECT_A_ID}`);

  await expect(more(page)).toContainText("Canvas");
  await expect(more(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("project-menu")).toBeInViewport({ ratio: 1 });
  const name = await page.locator("app-breadcrumbs .name").boundingBox();
  const menu = await page.getByTestId("project-menu").boundingBox();
  expect(menu.x - name.x).toBeGreaterThan(30);
  await expectNoOverflow(page);
  await more(page).click();
  expect(await names(options(page))).toEqual(NAMES);
  await page.keyboard.press("Escape");
  await page.getByTestId("project-menu").click();

  await expect(page.getByRole("option", { name: "Open app" })).toBeVisible();
});

test("marks the menu while it hides failed launches", async ({
  page,
  open,
}) => {
  const alert = page.getByTestId("more-sections-alert");
  await page.setViewportSize({ width: 1024, height: 800 });
  await open(`/projects/${PROJECT_A_ID}`);
  await expect(
    page.getByTestId("section-errors").getByTestId("section-badge"),
  ).toBeVisible();
  await expect(alert).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 700 });

  await expect(alert).toBeVisible();
  await expect(more(page)).toHaveAccessibleName(/failed launches/);
});

test("offers the project's actions and its app", async ({ page, open }) => {
  await open(`/projects/${PROJECT_A_ID}`);
  const app = page.getByTestId("project-open-app");

  await page.getByTestId("project-menu").click();

  await expect(page.getByRole("option")).toHaveText([
    "Settings",
    "Clone",
    "Export",
  ]);
  await expect(app).toHaveAttribute("href", `/play/${PROJECT_A_ID}`);
  await expect(app).toHaveAttribute("target", "_blank");
});

test("keeps the tabs in place while an edit is saved", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await open(`/projects/${PROJECT_A_ID}`);
  const status = page.getByTestId("project-save-status");
  const sections = page.getByTestId("project-sections");
  await expect(more(page)).toBeVisible();
  // the name's own length moves the tabs, so the new one is as long
  const width = async () => (await status.boundingBox()).width;
  const before = await width();
  const shown = await names(tabs(page));

  await page.getByTestId("project-name").fill("Small grahp");
  await expect(status).toHaveAttribute("data-status", "saved");

  expect(await width()).toBe(before);
  expect(await names(sections.getByRole("link"))).toEqual(shown);
  await expect(status).toHaveText("Saved");
});

test("reaches the visible tabs from the keyboard when the open one is collapsed", async ({
  page,
  open,
}) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await open(`/projects/${PROJECT_A_ID}/design`);
  await expect(more(page)).toHaveText("Design");
  await more(page).focus();

  await page.keyboard.press("ArrowLeft");
  await expect(tabs(page).last()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(more(page)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");

  await expect(tabs(page).nth(-2)).toBeFocused();
});

test("says that a save failed on a phone, beside the project's menu", async ({
  page,
  api,
  open,
  allowConsoleErrors,
}) => {
  allowConsoleErrors(/status of 500/, /Process HTTP error 500/);
  api.override("PATCH", /^\/api\/projects\/project_aaaa\/patch\//, {
    status: 500,
    text: "Broken",
  });
  await page.setViewportSize({ width: 375, height: 700 });
  await open(`/projects/${PROJECT_A_ID}`);
  const status = page.getByTestId("project-save-status");
  await expect(more(page)).toBeVisible();
  expect((await status.boundingBox()).width).toBeGreaterThanOrEqual(24);

  await page.getByTestId("project-name").fill("Small grahp");

  await expect(status).toHaveText("Save failed");
  await expect(page.getByTestId("project-menu")).toBeInViewport({ ratio: 1 });
  await expectNoOverflow(page);
});
