import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// Admins lock a Project so that only admins may deploy or delete it
// (ADR 0019). The switch in project settings applies at once, without Save.

test.describe("an admin", () => {
  test.use({ signedInAs: "admin" });

  test("locks and unlocks a project from its settings", async ({
    page,
    api,
    open,
  }) => {
    await open(`/projects/${PROJECT_A_ID}`);
    await expect(page.getByTestId("project-name")).toHaveValue("Small graph");
    await expect(page.getByTestId("lock-badge")).toHaveCount(0);

    await page.getByTestId("project-menu").click();
    await page.getByTestId("project-settings").click();
    const dialog = page.locator("tui-dialog");
    const lock = dialog.getByTestId("project-lock");
    // Taiga disables a switch without a form control (#715)
    await expect(lock).toBeEnabled();
    await expect(lock).not.toBeChecked();
    await lock.click();

    await expect(lock).toBeChecked();
    await expect(lock).toBeEnabled();
    expect(api.callsTo("PUT", /\/lock$/)).toHaveLength(1);
    expect(api.projects.get(PROJECT_A_ID)["lock"]).toBeTruthy();
    await expect(page.getByTestId("lock-badge")).toBeVisible();

    await lock.click();

    await expect(lock).not.toBeChecked();
    await expect(lock).toBeEnabled();
    expect(api.callsTo("DELETE", /\/lock$/)).toHaveLength(1);
    expect(api.projects.get(PROJECT_A_ID)["lock"]).toBeUndefined();
    await expect(page.getByTestId("lock-badge")).toHaveCount(0);
  });
});
