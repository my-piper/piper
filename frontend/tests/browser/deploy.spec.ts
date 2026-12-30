import { Page } from "@playwright/test";
import { launchPlain, PROJECT_A_ID, testCasePlain } from "../fixtures/plain";
import { ApiFixture } from "./support/api";
import { dismissDialog, expect, test } from "./support/test";

/** The current version of the Deploy at `path` (ADR 0023). */
const deployRow = (page: Page, path: string) =>
  page
    .getByTestId("deploy-version")
    .filter({ hasText: path })
    .filter({ has: page.getByTestId("current-badge") });

/** A version of the Deploy at `path`, by its number. */
const versionRow = (page: Page, path: string, version: number) =>
  page
    .getByTestId("deploy-version")
    .filter({ hasText: path })
    .filter({
      has: page.locator("td.version", {
        hasText: new RegExp(`^\\s*${version}\\s*$`),
      }),
    });

/** Clicks the current row's Delete deploy and confirms it in the dialog. */
async function remove(page: Page, path: string) {
  await deployRow(page, path)
    .getByRole("button", { name: "Delete deploy", exact: true })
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
  await open(`/projects/${PROJECT_A_ID}/deploy`);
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
  expect(
    api.deploys.map((d) => [
      d["prefix"],
      d["slug"],
      d["version"],
      d["current"],
    ]),
  ).toEqual([["user_owner", "project-a-v1", 1, true]]);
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
    await open(`/projects/${PROJECT_A_ID}/deploy`);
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
  await open(`/projects/${PROJECT_A_ID}/deploy`);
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
  await open(`/projects/${PROJECT_A_ID}/deploy`);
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

// Deploy versions (ADR 0023): an older version is made current again.
function seedVersions(api: ApiFixture, outputs: object[]) {
  const project = { _id: PROJECT_A_ID, title: "Project A" };
  api.deploys = outputs
    .map((out, i) => ({
      _id: `seed${i + 1}`.padStart(24, "0"),
      prefix: "user_owner",
      slug: "project-a-v1",
      version: i + 1,
      current: i === outputs.length - 1,
      ...(i === outputs.length - 1
        ? {
            currentSince: "2025-06-02T00:00:00.000Z",
            currentBy: { _id: "user_owner", name: "Olga Owner" },
          }
        : {}),
      whatIsChanged: `Change number ${i + 1}`,
      deployedAt: `2025-06-0${i + 1}T00:00:00.000Z`,
      deployedBy: { _id: "user_owner", name: "Olga Owner" },
      pipeline: { inputs: {}, outputs: out },
      project,
    }))
    .reverse();
}

test("rolls a deploy back to an older version", async ({ page, open, api }) => {
  const result = { result: { type: "string" } };
  seedVersions(api, [result, result]);
  await open(`/projects/${PROJECT_A_ID}/deploy`);
  await expect(deployRow(page, "user_owner/project-a-v1")).toContainText(
    "Change number 2",
  );

  await versionRow(page, "user_owner/project-a-v1", 1)
    .getByRole("button", { name: "Make current" })
    .click();
  const dialog = page.locator("tui-dialog");
  await expect(dialog).toContainText(
    "Deploy «user_owner/project-a-v1» will answer with version 1.",
  );
  await expect(dialog).not.toContainText("Deploy Nodes");
  await dialog
    .getByRole("button", { name: "Make current", exact: true })
    .click();

  await expect(deployRow(page, "user_owner/project-a-v1")).toContainText(
    "Change number 1",
  );
  await expect(deployRow(page, "user_owner/project-a-v1")).toContainText(
    "Olga Owner",
  );
  expect(api.deploys.map((d) => [d["version"], d["current"]])).toEqual([
    [2, false],
    [1, true],
  ]);
  await versionRow(page, "user_owner/project-a-v1", 2)
    .getByRole("button", { name: "Delete version" })
    .click();
  await expect(dialog).toContainText(
    "Version 2 of «user_owner/project-a-v1» will be deleted.",
  );
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(versionRow(page, "user_owner/project-a-v1", 2)).toHaveCount(0);
  expect(api.deploys.map((d) => d["version"])).toEqual([1]);
});

test("warns that Deploy Nodes need a refresh when a version's sockets differ", async ({
  page,
  open,
  api,
}) => {
  seedVersions(api, [{ text: { type: "string" } }, { json: { type: "json" } }]);
  await open(`/projects/${PROJECT_A_ID}/deploy`);

  await versionRow(page, "user_owner/project-a-v1", 1)
    .getByRole("button", { name: "Make current" })
    .click();
  const dialog = page.locator("tui-dialog");

  await expect(dialog).toContainText(
    "refresh the Deploy Nodes that use this address",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(api.deploys.map((d) => d["current"])).toEqual([true, false]);
});

test("hides what changes the live deploy of a locked project from an editor", async ({
  page,
  open,
  api,
}) => {
  seedVersions(api, [{}, {}]);
  lock(api);

  await open(`/projects/${PROJECT_A_ID}/deploy`);

  const older = versionRow(page, "user_owner/project-a-v1", 1);
  await expect(
    older.getByRole("button", { name: "Delete version" }),
  ).toBeVisible();
  await expect(older.getByRole("button", { name: "Make current" })).toHaveCount(
    0,
  );
  await expect(
    deployRow(page, "user_owner/project-a-v1").getByRole("button", {
      name: "Delete deploy",
      exact: true,
    }),
  ).toHaveCount(0);
});

test("deletes a deploy with all its versions, saying how many", async ({
  page,
  open,
  api,
}) => {
  seedVersions(api, [{}, {}, {}]);
  await open(`/projects/${PROJECT_A_ID}/deploy`);

  await deployRow(page, "user_owner/project-a-v1")
    .getByRole("button", { name: "Delete deploy", exact: true })
    .click();
  const dialog = page.locator("tui-dialog");
  await expect(dialog).toContainText("will be deleted with its 3 versions");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();

  await expect(page.getByTestId("deploy-version")).toHaveCount(0);
  expect(api.deploys).toEqual([]);
});

test("keeps the project's last deploys after a deploy", async ({
  page,
  open,
  api,
}) => {
  seedVersions(api, [{}, {}]);
  api.projects.get(PROJECT_A_ID)!["keepDeploys"] = 2;
  await open(`/projects/${PROJECT_A_ID}/deploy`);

  await deploy(page, api, "user_owner/project-a-v1");

  await expect(versionRow(page, "user_owner/project-a-v1", 3)).toContainText(
    "Current",
  );
  await expect(page.getByTestId("deploy-version")).toHaveCount(2);
  expect(api.deploys.map((d) => d["version"])).toEqual([3, 2]);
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
  await open(`/projects/${PROJECT_A_ID}/deploy`);
  await expect(page.getByLabel("Slug")).toHaveValue("project-a-v1");
  await describeChange(page);

  await expect(
    page.getByRole("button", { name: "Deploy", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Save draft" }).click();

  await expect(draftRow(page, "user_owner/project-a-v1")).toContainText(
    WHAT_IS_CHANGED,
  );
  const row = draftRow(page, "user_owner/project-a-v1");
  await expect(row.getByRole("button", { name: "Discard" })).toBeVisible();
  await expect(row.getByRole("button", { name: "Publish" })).toHaveCount(0);
  expect(api.deploys).toEqual([]);
});

// The publish gate (ADR 0040): a Project with Test Cases goes live through a
// Draft its tests passed on.
test("publishes a tested project's draft only after its tests passed on it", async ({
  page,
  open,
  api,
}) => {
  api.testCases = [testCasePlain()];
  api.testVerdict = "failed";
  await open(`/projects/${PROJECT_A_ID}/deploy`);
  await expect(page.getByLabel("Slug")).toHaveValue("project-a-v1");
  await describeChange(page);

  await expect(page.getByTestId("deploy-submit")).toBeDisabled();
  await expect(page.getByTestId("deploy-tests-hint")).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  const row = draftRow(page, "user_owner/project-a-v1");
  await expect(row.getByTestId("draft-tests-status")).toHaveText("Not run");
  await expect(row.getByTestId("draft-publish")).toBeDisabled();

  // the state leads to the Tests tab, on this Draft
  await row.getByTestId("draft-tests-state").click();
  await page.getByTestId("test-run-all").click();
  await expect(page.getByTestId("test-run-status")).toHaveText("Failed");
  await open(`/projects/${PROJECT_A_ID}/deploy`);
  await expect(row.getByTestId("draft-tests-status")).toHaveText("Failed");
  await expect(row.getByTestId("draft-publish")).toBeDisabled();

  api.testVerdict = "passed";
  await row.getByTestId("draft-tests-state").click();
  await page.getByTestId("test-run-all").click();
  await expect(page.getByTestId("test-run-status").first()).toHaveText(
    "Passed",
  );
  await open(`/projects/${PROJECT_A_ID}/deploy`);
  await expect(row.getByTestId("draft-tests-status")).toHaveText("Passed");
  await row.getByTestId("draft-publish").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Publish" })
    .click();

  await expect(page.getByTestId("version-tests")).toHaveText(
    "Tests: 1/1 passed",
  );
  expect(api.deploys).toMatchObject([
    { tests: { status: "passed", passed: 1, total: 1 } },
  ]);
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
    await open(`/projects/${PROJECT_A_ID}/deploy`);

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
    await open("/drafts");

    const row = page.locator("table tbody tr", { hasText: "Project A" });
    await expect(row).toContainText("user_owner/project-a-v1");
    await expect(row).toContainText("Olga Owner");
    await row.getByRole("link", { name: "Project A" }).click();
    await expect(page).toHaveURL(
      new RegExp(`/projects/${PROJECT_A_ID}/deploy`),
    );
  });
});

test.describe("as admin paging the drafts", () => {
  test.use({ signedInAs: "admin" });

  test("loads further drafts as the end of the list scrolls into view", async ({
    page,
    open,
    api,
  }) => {
    // 25 drafts, newest first: a page of 20, then the last 5
    api.drafts = Array.from({ length: 25 }, (_, i) => ({
      _id: `user_owner/draft-${i}`,
      prefix: "user_owner",
      slug: `draft-${i}`,
      whatIsChanged: WHAT_IS_CHANGED,
      draftedBy: { _id: "user_owner", name: "Olga Owner" },
      draftedAt: new Date(Date.UTC(2025, 5, 30 - i)).toISOString(),
      project: { _id: PROJECT_A_ID, title: "Project A" },
    }));
    await open("/drafts");
    const rows = page.locator("table tbody tr", { hasText: "Project A" });
    await expect(rows.first()).toBeVisible();

    // the end of the list comes into view, at once or once scrolled to
    await page.mouse.wheel(0, 10_000);

    await expect(rows).toHaveCount(25);
    await expect(rows.last()).toContainText("user_owner/draft-24");
    expect(
      api
        .callsTo("GET", /^\/api\/projects\/drafts$/)
        .map(({ query }) => query.get("cursor")),
    ).toEqual([null, "user_owner/draft-19"]);
    await expect(page.getByTestId("load-more")).toHaveCount(0);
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

  test("publishes a draft whose tests were not run, as an override", async ({
    page,
    open,
    api,
  }) => {
    api.drafts = [draft()];
    api.testCases = [testCasePlain()];
    await open(`/projects/${PROJECT_A_ID}/deploy`);

    await draftRow(page, "user_owner/project-a-v1")
      .getByTestId("draft-publish")
      .click();
    await expect(page.getByTestId("publish-override")).toContainText(
      "The tests were not run on this draft",
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Publish anyway" })
      .click();

    await expect(page.getByTestId("version-tests")).toHaveText(
      "Published by override, tests: not run",
    );
    expect(api.deploys).toMatchObject([
      { tests: { status: "not-run", override: true } },
    ]);
  });

  test("runs the test cases on a draft from its row, and drops the runs with the draft", async ({
    page,
    open,
    api,
  }) => {
    api.drafts = [draft()];
    api.testCases = [testCasePlain()];
    await open(`/projects/${PROJECT_A_ID}/deploy`);

    await draftRow(page, "user_owner/project-a-v1")
      .getByRole("link", { name: "user_owner/project-a-v1" })
      .click();
    await expect(page.getByTestId("test-target-draft")).toHaveAttribute(
      "aria-current",
      "true",
    );
    await page.getByTestId("test-run-all").click();

    await expect(page.getByTestId("test-run-status")).toHaveText("Passed");
    expect(api.testRuns).toMatchObject([
      {
        target: `draft:${draft()["_id"]}`,
        draft: { prefix: "user_owner", slug: "project-a-v1" },
        full: true,
      },
    ]);

    // the saved Project has runs of its own
    await page.getByTestId("test-target-canvas").click();
    await expect(page.getByTestId("test-runs-empty")).toBeVisible();

    await open(`/projects/${PROJECT_A_ID}/deploy`);
    await draftRow(page, "user_owner/project-a-v1")
      .getByTestId("draft-discard")
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Discard" })
      .click();
    await expect(page.getByTestId("drafts")).toHaveCount(0);
    expect(api.testRuns).toEqual([]);
  });

  test("reviews a draft's changes from its confirmation, then publishes it", async ({
    page,
    open,
    api,
  }) => {
    api.deploys = [
      {
        ...draft(),
        _id: "00000000000000000000000a",
        version: 3,
        current: true,
        deployedAt: "2025-06-01T00:00:00.000Z",
        launchRequest: { inputs: { topic: "Dogs" }, nodes: {} },
      },
    ];
    api.drafts = [
      { ...draft(), launchRequest: { inputs: { topic: "Cats" }, nodes: {} } },
    ];
    await open(`/projects/${PROJECT_A_ID}/deploy`);
    const dialogs = page.locator("tui-dialog");
    const confirmation = dialogs.filter({ hasText: "Publish draft?" });
    const changes = dialogs.filter({ hasText: "Draft changes:" });

    await draftRow(page, "user_owner/project-a-v1")
      .getByRole("button", { name: "Publish" })
      .click();
    await confirmation.getByRole("button", { name: "Changes" }).click();

    await expect(confirmation).toHaveCount(0);
    await expect(changes).toContainText("Version 3 (current) → Draft");
    await expect(
      changes.getByRole("button", { name: "Launch request" }),
    ).toHaveClass(/_active/);
    // side by side: each text in its own editor
    await expect(changes.locator(".editor.original")).toContainText("Dogs");
    await expect(changes.locator(".editor.modified")).toContainText("Cats");

    await changes.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(changes).toHaveCount(0);
    await confirmation
      .getByRole("button", { name: "Publish", exact: true })
      .click();

    await expect(page.getByTestId("drafts")).toHaveCount(0);
    expect(
      api
        .callsTo("POST", /\/drafts\/user_owner\/project-a-v1\/publish$/)
        .map((c) => c.body),
    ).toEqual([{ draftedAt: "2025-06-02T00:00:00.000Z" }]);
  });

  test("discards a draft and keeps the deploys", async ({
    page,
    open,
    api,
  }) => {
    api.drafts = [draft()];
    await open(`/projects/${PROJECT_A_ID}/deploy`);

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

test("keeps a concurrency limit typed without a scope ID and asks for the ID (#1092)", async ({
  page,
  open,
  api,
}) => {
  await open(`/projects/${PROJECT_A_ID}/deploy`);
  const card = page.getByTestId("project-scope");
  const limit = card.getByLabel("Max concurrent");

  await limit.fill("20");
  await limit.press("Tab");

  await expect(
    card.getByText("Enter an ID for the scope, or clear the limit too."),
  ).toBeVisible();
  await expect(limit).toHaveValue("20");
  await expect(
    card.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  expect(await api.callsTo("POST", /\/scope$/)).toEqual([]);
});

test("saves the Project's concurrency scope on its own, without a deploy", async ({
  page,
  open,
  api,
}) => {
  await open(`/projects/${PROJECT_A_ID}/deploy`);
  const card = page.getByTestId("project-scope");
  const save = card.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();

  await card.getByLabel("ID").fill("shared_scope");
  await card.getByLabel("Max concurrent").fill("3");
  await save.click();
  await expect(save).toBeDisabled();

  const posts = await api.callsTo("POST", /\/scope$/);
  expect(posts.map((c) => [c.status, c.body])).toEqual([
    [200, { scope: { id: "shared_scope", maxConcurrent: 3 } }],
  ]);
  expect(await api.callsTo("POST", /\/deploy$/)).toEqual([]);
  await expect(card.getByLabel("ID")).toHaveValue("shared_scope");
});
