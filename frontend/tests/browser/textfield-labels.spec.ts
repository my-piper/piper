import type { Page } from "@playwright/test";
import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// The room for a textfield's inside label (src/styles/sizes.scss, #416) needs
// the global styles, so it is checked in the real build.

/** Space between the field's top edge and its label's text, at least. */
const LABEL_SPACE = 3;

const FIELDS = ["Name", "Description", "Tags", "Version"];

/** How far each label's text starts below its field's top edge. */
async function labelOffsets(page: Page) {
  return page
    .locator("app-edit-pipeline-design tui-textfield")
    .evaluateAll((fields) =>
      fields.map((field) => {
        const label = field.querySelector("[tuiLabel]");
        const text = document.createRange();
        text.selectNodeContents(label);
        const offset =
          text.getBoundingClientRect().top - field.getBoundingClientRect().top;
        return [label.textContent.trim(), offset] as const;
      }),
    );
}

async function expectRoomForLabels(page: Page) {
  const offsets = await labelOffsets(page);
  expect(offsets.map(([label]) => label)).toEqual(FIELDS);

  // Labels move with a transition, so poll until they settle.
  await expect
    .poll(async () =>
      (await labelOffsets(page))
        .filter(([, offset]) => offset < LABEL_SPACE)
        .map(([label, offset]) => `${label} at ${offset.toFixed(1)}px`),
    )
    .toEqual([]);
}

test.describe("labels inside textfields", () => {
  test.beforeEach(async ({ page, open }) => {
    await open(`/en/projects/${PROJECT_A_ID}/design`);
    await expect(page.getByLabel("Name")).toHaveValue("Small graph");
  });

  test("sit below the top edge of fields with a value", async ({ page }) => {
    await page.getByLabel("Description").focus();

    await expectRoomForLabels(page);
  });

  test("sit below the top edge of focused empty fields", async ({ page }) => {
    await page.getByLabel("Description").fill("");
    await page.getByLabel("Tags").focus();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await expect(
      page.locator(
        "app-edit-pipeline-design tui-textfield[multi] tui-input-chip",
      ),
    ).toHaveCount(0);

    await page.getByLabel("Description").focus();

    await expectRoomForLabels(page);
  });
});
