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

// Deploy Drafts (ADR 0021): on a locked Project an editor saves a Draft and
// an admin publishes it.
function lock(api: ApiFixture) {
  api.projects.get(PROJECT_A_ID)!["lock"] = {
    createdBy: { _id: "user_admin" },
    createdAt: "2025-02-01T00:00:00.000Z",
  };
}

const draftRow = (page: Page, path: string) =>
  page.getByTestId("drafts").locator("tbody tr", { hasText: path });

test("saves a draft of a locked project instead of deploying", async ({
  page,
  open,
  api,
}) => {
  lock(api);
  await open(`/en/projects/${PROJECT_A_ID}/deploy`);
  await expect(page.getByLabel("Slug")).toHaveValue("project-a-v1");
  await describeChange(page);

  await expect(
    page.getByRole("button", { name: "Deploy", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Save draft" }).click();

  await expect(draftRow(page, "user_owner/project-a-v1")).toContainText(
    WHAT_IS_CHANGED,
  );
  await expect(
    draftRow(page, "user_owner/project-a-v1").getByRole("button", {
      name: "Publish",
    }),
  ).toHaveCount(0);
  expect(api.deploys).toEqual([]);
});

test.describe("as admin reviewing a draft", () => {
  test.use({ signedInAs: "admin" });

  test("publishes the draft of a locked project", async ({
    page,
    open,
    api,
  }) => {
    lock(api);
    api.drafts = [
      {
        _id: "user_owner_project-a-v1",
        prefix: "user_owner",
        slug: "project-a-v1",
        whatIsChanged: WHAT_IS_CHANGED,
        draftedBy: { _id: "user_owner", name: "Olga Owner" },
        draftedAt: "2025-06-02T00:00:00.000Z",
        project: { _id: PROJECT_A_ID, title: "Project A" },
      },
    ];
    await open(`/en/projects/${PROJECT_A_ID}/deploy`);

    await draftRow(page, "user_owner/project-a-v1")
      .getByRole("button", { name: "Publish" })
      .click();
    const dialog = page.locator("tui-dialog");
    await expect(dialog).toContainText("user_owner/project-a-v1");
    await dialog.getByRole("button", { name: "Publish", exact: true }).click();

    await expect(deployRow(page, "user_owner/project-a-v1")).toContainText(
      WHAT_IS_CHANGED,
    );
    await expect(page.getByTestId("drafts")).toHaveCount(0);
    expect(api.drafts).toEqual([]);
  });

  test("lists drafts awaiting publish across projects", async ({
    page,
    open,
    api,
  }) => {
    api.drafts = [
      {
        _id: "user_owner_project-a-v1",
        prefix: "user_owner",
        slug: "project-a-v1",
        whatIsChanged: WHAT_IS_CHANGED,
        draftedBy: { _id: "user_owner", name: "Olga Owner" },
        draftedAt: "2025-06-02T00:00:00.000Z",
        project: { _id: PROJECT_A_ID, title: "Project A" },
      },
    ];
    await open("/en/drafts");

    const row = page.locator("table tbody tr", { hasText: "Project A" });
    await expect(row).toContainText("user_owner/project-a-v1");
    await expect(row).toContainText("Olga Owner");
    await row.getByRole("link", { name: "Project A" }).click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${PROJECT_A_ID}/deploy`),
    );
  });
});

test.describe("as admin testing a draft", () => {
  test.use({ signedInAs: "admin" });

  const draft = () => ({
    _id: "user_owner_project-a-v1",
    prefix: "user_owner",
    slug: "project-a-v1",
    whatIsChanged: WHAT_IS_CHANGED,
    draftedBy: { _id: "user_owner", name: "Olga Owner" },
    draftedAt: "2025-06-02T00:00:00.000Z",
    project: { _id: PROJECT_A_ID, title: "Project A" },
    pipeline: { start: { nodes: [] as string[] }, nodes: {}, flows: {} },
    launchRequest: { inputs: {}, nodes: {} },
  });

  test("runs a draft's test from its dialog", async ({ page, open, api }) => {
    api.drafts = [draft()];
    await open(`/en/projects/${PROJECT_A_ID}/deploy`);

    await draftRow(page, "user_owner/project-a-v1")
      .getByRole("link", { name: "user_owner/project-a-v1" })
      .click();
    const dialog = page.locator("tui-dialog");
    await expect(dialog).toContainText("Olga Owner");
    await dialog.getByRole("button", { name: "Run test" }).click();

    await expect(
      dialog.getByRole("link", { name: "Open the test launch" }),
    ).toHaveAttribute("href", /\/launches\/draft-test-launch$/);
    expect(
      api
        .callsTo("POST", /\/drafts\/user_owner\/project-a-v1\/launch$/)
        .map((c) => c.body),
    ).toEqual([{ inputs: {} }]);
  });

  test("discards a draft and keeps the deploys", async ({
    page,
    open,
    api,
  }) => {
    api.drafts = [draft()];
    await open(`/en/projects/${PROJECT_A_ID}/deploy`);

    await draftRow(page, "user_owner/project-a-v1")
      .getByRole("button", { name: "Discard" })
      .click();
    const dialog = page.locator("tui-dialog");
    await expect(dialog).toContainText("the deploy there keeps answering");
    await dialog.getByRole("button", { name: "Discard", exact: true }).click();

    await expect(page.getByTestId("drafts")).toHaveCount(0);
    expect(api.drafts).toEqual([]);
  });
});
