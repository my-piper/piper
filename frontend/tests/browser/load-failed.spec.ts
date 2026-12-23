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

test("shows the error again when a page that always crashes is tried again (#1111)", async ({
  page,
  api,
  open,
  allowConsoleErrors,
}) => {
  allowConsoleErrors(/TypeError/);
  // the page can't render an asset that isn't there
  const broken = { status: 200, json: [null] as unknown[] };
  api.override("GET", /^\/api\/assets$/, broken, 2);
  await open("/assets");
  const crashed = page.getByTestId("page-crash");
  await expect(crashed).toContainText("This page stopped working");

  const reloaded = page.waitForEvent("load");
  await crashed.getByRole("button", { name: "Try again" }).click();
  await reloaded;

  await expect(crashed).toBeVisible();
  await expect(page.getByTestId("app-sidebar")).toBeVisible();
  await crashed.getByRole("link", { name: "All pipelines" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(crashed).toHaveCount(0);
});

test("sends the error page's own address to the pipelines", async ({
  page,
  open,
}) => {
  await open("/load-failed");

  await expect(page).toHaveURL(/\/projects$/);
});
