import { Page } from "@playwright/test";
import { Plain, PROJECT_A_ID, promptFlows } from "../fixtures/plain";
import { expect, test } from "./support/test";

const INPUTS = 20;

/** Pipeline inputs enough to make the launch form taller than the window. */
function manyInputs(): Plain {
  return Object.fromEntries(
    Array.from({ length: INPUTS }, (_, i) => [
      `field_${i + 1}`,
      {
        order: i + 1,
        title: `Field ${i + 1}`,
        type: "string",
        arrange: { x: 20, y: 40 + 80 * i },
        flows: promptFlows(`field_${i + 1}`),
      },
    ]),
  );
}

async function openSection(
  page: Page,
  open: (path: string) => Promise<void>,
  section: string,
) {
  await open(`/en/play/${PROJECT_A_ID}/${section}`);
  await expect(page.getByTestId("play-form")).toBeVisible();
}

/** How far the form column reaches below the window. */
async function formOverflow(page: Page) {
  return page.getByTestId("play-form").evaluate((form) => {
    return form.getBoundingClientRect().bottom - window.innerHeight;
  });
}

// A launch form taller than the window scrolls its inputs and keeps Run in
// view, on the tabs where the page scrolls and on the full-bleed Scheme (#823).
test.describe("a tall launch form", () => {
  test.beforeEach(({ api }) => {
    const pipeline = api.projects.get(PROJECT_A_ID)["pipeline"] as Plain;
    pipeline["inputs"] = manyInputs();
  });

  for (const section of ["readme", "scheme"]) {
    test(`scrolls its inputs on the ${section} tab`, async ({ page, open }) => {
      await openSection(page, open, section);
      const form = page.getByTestId("play-form");
      const last = form.getByText(`Field ${INPUTS}`, { exact: true });

      await expect(form.getByTestId("play-run")).toBeInViewport();
      expect(await formOverflow(page)).toBeLessThanOrEqual(0);
      await expect(last).not.toBeInViewport();

      await form.locator(".inputs").evaluate((inputs) => {
        inputs.scrollTop = inputs.scrollHeight;
      });

      await expect(last).toBeInViewport();
      await expect(form.getByTestId("play-run")).toBeInViewport();
      expect(await formOverflow(page)).toBeLessThanOrEqual(0);
    });
  }
});
