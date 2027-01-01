import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// An Archived Project is hidden from the Projects list unless asked for, and
// its Deploys refuse calls (ADR 0042). The switch in project settings applies
// at once; the Project's page says who archived it and unarchives it.

test("archives a project, finds it with Show archived and unarchives it", async ({
  page,
  api,
  open,
}) => {
  await open(`/projects/${PROJECT_A_ID}`);
  await expect(page.getByTestId("project-name")).toHaveValue("Small graph");
  await expect(page.getByTestId("project-archived")).toHaveCount(0);

  await page.getByTestId("project-menu").click();
  await page.getByTestId("project-settings").click();
  const dialog = page.locator("tui-dialog");
  await dialog.getByTestId("project-archive").click();

  // the switch turns at the click; the badge shows once it is archived
  await expect(page.getByTestId("archive-badge")).toBeVisible();
  await expect(dialog.getByTestId("project-archive")).toBeChecked();
  expect(api.callsTo("PUT", /\/archive$/)).toHaveLength(1);
  expect(api.projects.get(PROJECT_A_ID)["archive"]).toBeTruthy();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("project-archived")).toContainText(
    "its deploys can't be called",
  );

  await open("/projects");
  const row = page.getByRole("link", { name: "Project A", exact: true });
  await expect(page.getByTestId("show-archived")).not.toBeChecked();
  await expect(row).toHaveCount(0);

  await page.getByTestId("show-archived").click();

  await expect(row).toBeVisible();
  await expect(page.getByTestId("archive-badge")).toBeVisible();

  await row.click();
  await page.getByTestId("project-unarchive").click();

  await expect(page.getByTestId("project-archived")).toHaveCount(0);
  expect(api.callsTo("DELETE", /\/archive$/)).toHaveLength(1);
  expect(api.projects.get(PROJECT_A_ID)["archive"]).toBeUndefined();
});
