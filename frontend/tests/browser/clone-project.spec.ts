import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// The Clone dialog belongs to the Projects page. Opened from another page,
// the router creates that page and its dialog in one navigation (#1105).

test("the project menu's Clone opens the dialog", async ({ page, open }) => {
  await open(`/projects/${PROJECT_A_ID}`);

  await page.getByTestId("project-menu").click();
  await page.getByTestId("project-clone").click();

  const dialog = page.locator("tui-dialog");
  await expect(dialog.locator("header")).toHaveText("Clone project");
  await expect(dialog.getByTestId("project-title")).toHaveValue(/ \(copy\)$/);
  await expect(page).toHaveURL(new RegExp(`/projects/clone/${PROJECT_A_ID}$`));
});

test("Forward from the project opens the dialog again", async ({
  page,
  open,
}) => {
  await open(`/projects/${PROJECT_A_ID}`);
  await page.getByTestId("project-menu").click();
  await page.getByTestId("project-clone").click();
  const dialog = page.locator("tui-dialog");
  await expect(dialog.locator("header")).toHaveText("Clone project");
  await page.goBack();
  await expect(page.getByTestId("project-menu")).toBeVisible();
  await expect(dialog).toHaveCount(0);

  await page.goForward();

  await expect(dialog.locator("header")).toHaveText("Clone project");
});
