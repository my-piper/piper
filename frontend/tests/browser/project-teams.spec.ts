import { Plain, PROJECT_A_ID, TEAM_ID, USER_IDS } from "../fixtures/plain";
import { expect, test } from "./support/test";

// Projects shared with a Team (ADR 0012). The fixture's Team "Design" has the
// owner and the editor as members; project A is the owner's.

test("assigns a Team in project settings and filters the list by it", async ({
  page,
  api,
  open,
}) => {
  await open(`/projects/${PROJECT_A_ID}`);
  await expect(page.getByTestId("project-name")).toHaveValue("Small graph");
  await expect(page.getByTestId("team-badge")).toHaveCount(0);

  await page.getByTestId("project-menu").click();
  await page.getByTestId("project-settings").click();
  const dialog = page.locator("tui-dialog");
  const team = dialog.getByTestId("project-team");
  await expect(team).toBeEnabled();
  await team.selectOption({ label: "Design" });
  await dialog.getByRole("button", { name: "Save" }).click();

  await expect(dialog).toBeHidden();
  const [saved] = api.callsTo("POST", /\/settings$/);
  expect(saved.body).toMatchObject({ team: { _id: TEAM_ID } });
  expect(api.projects.get(PROJECT_A_ID)["team"]).toEqual({ _id: TEAM_ID });
  await expect(
    page.locator("[data-testid=project-crumbs] [data-testid=team-badge]"),
  ).toHaveText("Design");

  await page
    .getByTestId("project-crumbs")
    .getByRole("link", { name: "Pipelines" })
    .click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.locator("tbody [data-testid=team-badge]")).toHaveText([
    "Design",
  ]);
  const filter = page.getByTestId("team-filter");
  await filter.selectOption({ label: "Personal" });
  await expect(page.locator("tbody a[tuiLink]")).toHaveCount(0);
  await filter.selectOption({ label: "Design" });
  await expect(page.locator("tbody a[tuiLink]")).toHaveText(["Small graph"]);
});

test("creates a project in a Team from the New project dialog", async ({
  page,
  api,
  open,
}) => {
  await open("/projects/new");
  const dialog = page.getByRole("dialog");

  await dialog.getByTestId("project-title").fill("Shared project");
  await dialog.getByTestId("project-team").selectOption({ label: "Design" });
  await dialog.getByTestId("create-project").click();

  await expect(page).toHaveURL(/\/projects\/project_new_\d+/);
  const [created] = api.callsTo("POST", /^\/api\/projects$/);
  expect(created.body).toMatchObject({
    title: "Shared project",
    team: { _id: TEAM_ID },
  });
  await expect(
    page.locator("[data-testid=project-crumbs] [data-testid=team-badge]"),
  ).toHaveText("Design");
});

test.describe("a Team member", () => {
  test.use({ signedInAs: "editor" });

  test("sees the Team in settings but can't change it", async ({
    page,
    api,
    open,
  }) => {
    (api.projects.get(PROJECT_A_ID) as Plain)["team"] = { _id: TEAM_ID };
    await open(`/projects/${PROJECT_A_ID}`);

    await page.getByTestId("project-menu").click();
    await page.getByTestId("project-settings").click();
    const dialog = page.locator("tui-dialog");

    await expect(dialog.getByTestId("project-team")).toBeDisabled();
    await expect(dialog.getByTestId("project-team-hint")).toHaveText(
      "Only the project's owner or an admin can change its team.",
    );
  });
});

test("asks to reload when another save came first", async ({
  page,
  api,
  open,
  allowConsoleErrors,
}) => {
  allowConsoleErrors(/status of 400/, /Process HTTP error 400/);
  api.override("PATCH", /^\/api\/projects\/project_aaaa\/patch\//, {
    status: 400,
    text: "Version on sever is more fresh version rev_other",
  });
  await open(`/projects/${PROJECT_A_ID}`);
  const title = page.getByTestId("project-name");
  await expect(title).toHaveValue("Small graph");

  await title.fill("Renamed graph");
  const message = page.getByTestId("project-stale");
  await expect(message).toContainText(
    "This project was changed by someone else. Reload to get the latest version.",
  );
  await page.getByTestId("project-reload").click();

  await expect(message).toBeHidden();
  await expect(title).toHaveValue("Small graph");
  expect(
    api.callsTo("GET", new RegExp(`^/api/projects/${PROJECT_A_ID}$`)),
  ).toHaveLength(2);
});

// A viewer of the project's Team (ADR 0030): the editor views "Design" here.
test.describe("a Team viewer", () => {
  test.use({ signedInAs: "editor" });

  test.beforeEach(({ api }) => {
    Object.assign(api.teams.get(TEAM_ID) as Plain, {
      members: [USER_IDS.owner],
      viewers: [USER_IDS.editor],
    });
    (api.projects.get(PROJECT_A_ID) as Plain)["team"] = { _id: TEAM_ID };
  });

  test("opens the project read-only, with no settings and no launch", async ({
    page,
    api,
    open,
  }) => {
    await open(`/projects/${PROJECT_A_ID}`);

    await expect(page.getByTestId("project-view-only")).toHaveText("View only");
    await expect(page.getByTestId("project-name")).toBeDisabled();
    await expect(page.getByTestId("run-pipeline")).toHaveCount(0);
    await page.getByTestId("project-menu").click();
    await expect(page.getByTestId("project-clone")).toBeVisible();
    await expect(page.getByTestId("project-settings")).toHaveCount(0);
    await page.keyboard.press("Escape");
    expect(api.callsTo("PATCH", /\/patch\//)).toHaveLength(0);

    // leaving waits for the project to be saved: a viewer's is at once
    await page
      .getByTestId("project-crumbs")
      .getByRole("link", { name: "Pipelines" })
      .click();
    await expect(page).toHaveURL(/\/projects$/);
  });

  test("can't run the project from the playground", async ({ page, open }) => {
    await open(`/play/${PROJECT_A_ID}`);

    await expect(page.getByTestId("play-run")).toBeDisabled();
    await expect(page.getByTestId("play-view-only")).toHaveText(
      "Viewers can't launch",
    );
  });
});
