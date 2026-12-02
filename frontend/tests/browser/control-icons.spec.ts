import type { Locator } from "@playwright/test";
import { expect, test } from "./support/test";

// Icons in 28px m controls (src/styles/sizes.scss, #611) need the global
// styles, so they are checked in the real build.

/** Taiga draws an icon in ::before at its font size. */
async function startIconSize(control: Locator) {
  return control.evaluate((element) =>
    parseFloat(getComputedStyle(element, "::before").fontSize),
  );
}

test.describe("icons in m controls", () => {
  test.beforeEach(async ({ page, open }) => {
    await open("/en/projects");
    await expect(page.getByRole("link", { name: "Project A" })).toBeVisible();
  });

  test("leave room above and below in the search field", async ({ page }) => {
    const field = page.locator("form.search tui-textfield");

    const icon = await startIconSize(field);
    const { height } = await field.boundingBox();

    expect(height).toBe(28);
    expect(icon).toBe(16);
  });

  test("match the textfields' in buttons", async ({ page }) => {
    const create = page.getByRole("link", { name: "Create" });

    const icon = await startIconSize(create);

    expect(icon).toBe(16);
  });
});
