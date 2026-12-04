import { expect, test } from "./support/test";

test("renames the signed-in user from the account menu", async ({
  page,
  api,
  open,
}) => {
  await open("/en/projects");
  const account = page.getByRole("button", { name: "Account" });
  await account.click();
  const menu = page.locator("tui-dropdown");
  await expect(menu.locator(".user")).toContainText("owner@piper.test");

  await menu.getByRole("option", { name: "Change name" }).click();
  const dialog = page.locator("tui-dialog");
  await expect(dialog.locator("header")).toHaveText("Change name");
  await dialog.getByPlaceholder("Name").fill("  Olivia Owner ");
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog).toHaveCount(0);
  const [renamed] = api.callsTo("PATCH", /^\/api\/me$/);
  expect(renamed.body).toEqual({ name: "Olivia Owner" });
  await account.click();
  await expect(menu.locator(".user")).toContainText("Olivia Owner");
});

test.describe("admin Users page", () => {
  test.use({ signedInAs: "admin" });

  test("creates a user, who comes first in the list", async ({
    page,
    api,
    open,
  }) => {
    await open("/en/users");
    const names = page.locator("tbody tr td:first-child");
    await expect(names).toHaveText([
      "user_owner",
      "user_engineer",
      "user_admin",
      "user_stranger",
    ]);

    await page.getByRole("link", { name: "Create" }).click();
    const dialog = page.locator("tui-dialog");
    await expect(dialog.locator("header")).toHaveText("Create user");
    await dialog.getByTestId("user-name").fill("Nina New");
    await dialog.getByTestId("user-email").fill("nina@piper.test");
    await dialog.getByTestId("generate-password").click();
    await dialog.getByTestId("role-engineer").check();
    await dialog.getByTestId("save-user").click();

    await expect(page).toHaveURL(/\/en\/users$/);
    const [created] = api.callsTo("POST", /^\/api\/users$/);
    expect(created.body).toMatchObject({
      name: "Nina New",
      email: "nina@piper.test",
      roles: ["engineer"],
    });
    await expect(names.first()).toHaveText("Nina New");
    await expect(page.locator("tbody tr").first()).toContainText("Engineer");
  });

  test("shows an edited user's new name and roles in their row", async ({
    page,
    api,
    open,
  }) => {
    await open("/en/users");

    await page.getByRole("link", { name: "user_engineer" }).click();
    const dialog = page.locator("tui-dialog");
    await expect(dialog.getByTestId("user-email")).toHaveValue(
      "engineer@piper.test",
    );
    await dialog.getByTestId("user-name").fill("Erin Engineer");
    await dialog.getByTestId("role-admin").check();
    await dialog.getByTestId("save-user").click();

    await expect(page).toHaveURL(/\/en\/users$/);
    const [saved] = api.callsTo("PATCH", /^\/api\/users\/user_engineer$/);
    expect(saved.body).toMatchObject({
      name: "Erin Engineer",
      roles: ["admin", "engineer"],
    });
    const row = page.locator("tbody tr").nth(1);
    await expect(row.locator("td").first()).toHaveText("Erin Engineer");
    await expect(row.locator("[tuiChip]")).toHaveText(["Admin", "Engineer"]);
  });
});
