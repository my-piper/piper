import { expect, test } from "./support/test";

test.describe("admin Teams page", () => {
  test.use({ signedInAs: "admin" });

  test("creates a team with members picked by email", async ({
    page,
    api,
    open,
  }) => {
    await open("/teams");
    await expect(page.locator("tbody td.members")).toHaveText([
      "owner@piper.test, editor@piper.test",
    ]);

    await page.getByRole("link", { name: "Create" }).click();
    const dialog = page.locator("tui-dialog");
    await expect(dialog.locator("header")).toHaveText("Create team");
    await dialog.getByTestId("team-name").fill(" Research ");
    await dialog.getByTestId("team-members").click();
    await dialog.getByTestId("team-members").pressSequentially("stran");
    await page.getByRole("option", { name: "stranger@piper.test" }).click();
    await dialog.getByTestId("team-name").click();
    await dialog.getByTestId("save-team").click();

    await expect(page).toHaveURL(/\/teams$/);
    const [created] = api.callsTo("POST", /^\/api\/teams$/);
    expect(created.body).toEqual({
      name: "Research",
      members: ["user_stranger"],
      viewers: [],
    });
    await expect(page.locator("tbody td.name")).toHaveText([
      "Design",
      "Research",
    ]);
    await expect(page.locator("tbody td.members").nth(1)).toHaveText(
      "stranger@piper.test",
    );
  });

  test("adds a viewer picked by email and shows them in the list", async ({
    page,
    api,
    open,
  }) => {
    await open("/teams");
    await page.locator("tbody a.edit").first().click();
    const dialog = page.locator("tui-dialog");

    await dialog.getByTestId("team-viewers").click();
    await dialog.getByTestId("team-viewers").pressSequentially("stran");
    await page.getByRole("option", { name: "stranger@piper.test" }).click();
    await dialog.getByTestId("team-name").click();
    await dialog.getByTestId("save-team").click();

    await expect(page).toHaveURL(/\/teams$/);
    const [updated] = api.callsTo("PATCH", /^\/api\/teams\//);
    expect(updated.body).toMatchObject({ viewers: ["user_stranger"] });
    await expect(page.getByTestId("team-viewers")).toHaveText(
      "Viewers: stranger@piper.test",
    );
    await expect(page.getByTestId("team-count")).toHaveText(
      "2 members · 1 viewer",
    );
  });

  test("refuses a taken name and keeps the dialog open", async ({
    page,
    open,
    allowConsoleErrors,
  }) => {
    allowConsoleErrors(/status of 409/, /Process HTTP error 409/);
    await open("/teams/add");
    const dialog = page.locator("tui-dialog");

    await dialog.getByTestId("team-name").fill("design");
    await dialog.getByTestId("save-team").click();

    await expect(dialog.getByTestId("team-name-error")).toHaveText(
      "A team with this name already exists",
    );
    await expect(page).toHaveURL(/\/teams\/add$/);
  });

  test("renames a team and deletes it", async ({ page, api, open }) => {
    await open("/teams");

    await page.locator("tbody a.edit").first().click();
    const dialog = page.locator("tui-dialog");
    await expect(dialog.locator("header")).toHaveText("Edit team: Design");
    await dialog.getByTestId("team-name").fill("Design team");
    await dialog.getByTestId("save-team").click();
    await expect(page.locator("tbody td.name")).toHaveText(["Design team"]);

    await page.locator("tbody button.delete").click();
    await page
      .locator("tui-dialog")
      .getByRole("button", { name: "Delete", exact: true })
      .click();

    await expect(page.locator("tbody tr.empty")).toHaveText("No teams yet");
    expect(api.callsTo("DELETE", /^\/api\/teams\/team_design$/)).toHaveLength(
      1,
    );
  });

  test("Esc closes the member picker first, then the dialog; a click outside keeps it", async ({
    page,
    open,
  }) => {
    await open("/teams/add");
    const dialog = page.locator("tui-dialog");
    await dialog.getByTestId("team-name").fill("Research");
    await page.mouse.click(5, 5);
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("team-members").click();
    await dialog.getByTestId("team-members").pressSequentially("stran");
    const option = page.getByRole("option", { name: "stranger@piper.test" });
    await expect(option).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(option).toBeHidden();
    await expect(dialog).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/teams$/);
  });
});
