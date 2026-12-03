import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// A Piper icon is a mask in ::before painted with --icon-color (#659): inside
// a primary button it must take the button's on-accent text color instead.

for (const colorScheme of ["light", "dark"] as const) {
  test(`draws the Launch button's icon in its text color (${colorScheme})`, async ({
    page,
    open,
  }) => {
    await page.emulateMedia({ colorScheme });
    await open(`/en/projects/${PROJECT_A_ID}`);
    const launch = page.getByTestId("run-pipeline");
    await expect(launch).toBeVisible();

    const { icon, text } = await launch.evaluate((element) => ({
      icon: getComputedStyle(element, "::before").backgroundColor,
      text: getComputedStyle(element).color,
    }));

    expect(icon).toBe(text);
  });
}
