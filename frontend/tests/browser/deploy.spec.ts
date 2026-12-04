import { Page } from "@playwright/test";
import { launchPlain, PROJECT_A_ID } from "../fixtures/plain";
import { ApiFixture } from "./support/api";
import { dismissDialog, expect, test } from "./support/test";

const deployRow = (page: Page, path: string) =>
  page.locator("table tbody tr", { hasText: path });

/** Clicks a row's Delete and confirms it in the dialog. */
async function remove(page: Page, path: string) {
  await deployRow(page, path)
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  const dialog = page.locator("tui-dialog");
  await expect(dialog).toContainText(`Deploy «${path}» will be deleted`);
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
}

const WHAT_IS_CHANGED = "Summaries are shorter";

/** Fills the required What is changed, which a deploy clears. */
async function describeChange(page: Page) {
  await page.getByLabel("What is changed").fill(WHAT_IS_CHANGED);
}

async function deploy(page: Page, api: ApiFixture, path: string) {
  await expect(page.getByLabel("Slug")).toHaveValue("project-a-v1");
  await describeChange(page);
  await page.getByRole("button", { name: "Deploy", exact: true }).click();
  await expect(deployRow(page, path)).toBeVisible();
  return api.callsTo("POST", /\/deploy$/);
}

test("creates a deployment after a failed attempt and lists it", async ({
  page,
  open,
  api,
  allowConsoleErrors,
}) => {
  allowConsoleErrors(/status of 500/, /Process HTTP error 500/);
  api.override("POST", /\/api\/projects\/project_aaaa\/deploy$/, {
    status: 500,
    text: "SERVICE_OFFLINE|Our service temporarily unavailable",
  });
  await open(`/en/projects/${PROJECT_A_ID}/deploy`);
  await expect(page.getByLabel("Slug")).toHaveValue("project-a-v1");
  const blocked = page.getByRole("button", { name: "Deploy", exact: true });
  await expect(blocked).toBeDisabled();
  await describeChange(page);

  await page.getByRole("button", { name: "Deploy", exact: true }).click();
  await expect(page.locator("tui-dialog")).toContainText("SERVICE_OFFLINE");
  await dismissDialog(page);
  const posts = await deploy(page, api, "user_owner/project-a-v1");

  const body = {
    prefix: "user_owner",
    slug: "project-a-v1",
    whatIsChanged: WHAT_IS_CHANGED,
  };
  expect(posts.map((c) => [c.status, c.body])).toEqual([
    [500, body],
    [204, body],
  ]);
  expect(api.deploys.map((d) => d["_id"])).toEqual(["user_owner_project-a-v1"]);
  await expect(deployRow(page, "user_owner/project-a-v1")).toContainText(
    WHAT_IS_CHANGED,
  );
});

test.describe("as admin", () => {
  test.use({ signedInAs: "admin" });

  test("deletes a deployment and refreshes the list", async ({
    page,
    open,
    api,
  }) => {
    await open(`/en/projects/${PROJECT_A_ID}/deploy`);
    await deploy(page, api, "user_admin/project-a-v1");

    await remove(page, "user_admin/project-a-v1");

    await expect(deployRow(page, "user_admin/project-a-v1")).toHaveCount(0);
    expect(api.callsTo("DELETE", /^\/api\/deploys\//)).toEqual([
      expect.objectContaining({
        path: "/api/deploys/user_admin/project-a-v1",
        status: 204,
      }),
    ]);
    expect(api.deploys).toEqual([]);
  });
});

// Regression: the UI used to send DELETE /api/deploys/<prefix>_<slug>, which
// backend/api/deploys/remove-deploy.ts routes to admin-only /api/deploys/:slug.
test("lets the owner delete their own deployment", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}/deploy`);
  await deploy(page, api, "user_owner/project-a-v1");

  await remove(page, "user_owner/project-a-v1");

  await expect(deployRow(page, "user_owner/project-a-v1")).toHaveCount(0, {
    timeout: 5_000,
  });
});

test("lists a deployment's calls, nested ones linked to their caller", async ({
  page,
  open,
  api,
}) => {
  const deployOf = { prefix: "user_owner", slug: "project-a-v1" };
  api.launches.set("launch_api", {
    ...launchPlain(),
    _id: "launch_api",
    deploy: deployOf,
    calledVia: "api",
    comment: "API call from 203.0.113.7",
  });
  api.launches.set("launch_nested", {
    ...launchPlain(),
    _id: "launch_nested",
    deploy: deployOf,
    calledVia: "child",
    parent: "launch_parent",
    parentNode: "call_summary",
    callers: ["project_bbbb:call_summary"],
  });
  api.launches.set("launch_ui", { ...launchPlain(), _id: "launch_ui" });
  await open(`/en/projects/${PROJECT_A_ID}/deploy`);
  await deploy(page, api, "user_owner/project-a-v1");

  await deployRow(page, "user_owner/project-a-v1")
    .getByRole("link", { name: "Calls" })
    .click();

  await expect(page).toHaveURL(
    new RegExp(
      `/projects/${PROJECT_A_ID}/launches/deploy/user_owner/project-a-v1$`,
    ),
  );
  await expect(page.getByTestId("deploy-calls")).toContainText(
    "user_owner/project-a-v1",
  );
  const cards = page.getByTestId("launches-cards").locator(".card");
  await expect(cards).toHaveCount(2);
  await expect(cards.getByTestId("launch-called-via")).toHaveText([
    "nested, from project_bbbb:call_summary",
    "API",
  ]);

  await page.getByTestId("all-launches").click();

  await expect(page).toHaveURL(
    new RegExp(`/projects/${PROJECT_A_ID}/launches$`),
  );
  await expect(page.getByTestId("launches-cards").locator(".card")).toHaveCount(
    3,
  );
});
