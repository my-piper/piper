import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

test("says a deleted project is not found and leads back to the pipelines (#1095)", async ({
  page,
  open,
  allowConsoleErrors,
}) => {
  allowConsoleErrors(/status of 404/, /Process HTTP error 404/);
  await open("/projects/deadbeef00/deploy");
  const failed = page.getByTestId("load-failed");

  await expect(failed).toContainText("Project not found");
  await expect(failed.getByRole("button", { name: "Try again" })).toHaveCount(
    0,
  );
  expect(new URL(page.url()).pathname).toBe("/projects/deadbeef00/deploy");

  await failed.getByRole("link", { name: "All pipelines" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(failed).toHaveCount(0);
});

test("says a launch that is gone is not found and leads back to the launches (#1095)", async ({
  page,
  open,
  allowConsoleErrors,
}) => {
  allowConsoleErrors(/status of 404/, /Process HTTP error 404/);
  await open("/launches/deadbeef00");
  const failed = page.getByTestId("load-failed");

  await expect(failed).toContainText("Launch not found");
  await failed.getByRole("link", { name: "All launches" }).click();

  await expect(page).toHaveURL(/\/launches$/);
  await expect(failed).toHaveCount(0);
});

test("offers to try a failed load again, which opens the page (#1095)", async ({
  page,
  open,
  allowConsoleErrors,
}) => {
  allowConsoleErrors(/status of 500/, /Process HTTP error 500/);
  let down = true;
  await page.route(`**/api/projects/${PROJECT_A_ID}`, (route) =>
    down
      ? route.fulfill({ status: 500, contentType: "text/plain", body: "Down" })
      : route.fallback(),
  );
  await open(`/projects/${PROJECT_A_ID}/deploy`);
  const failed = page.getByTestId("load-failed");
  await expect(failed).toContainText("This page could not be loaded");

  down = false;
  await failed.getByRole("button", { name: "Try again" }).click();

  await expect(page.getByTestId("project-scope")).toBeVisible();
  await expect(failed).toHaveCount(0);
});

test("sends the error page's own address to the pipelines", async ({
  page,
  open,
}) => {
  await open("/load-failed");

  await expect(page).toHaveURL(/\/projects$/);
});
