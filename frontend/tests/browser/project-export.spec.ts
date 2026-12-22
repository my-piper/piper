import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// Project export (#762): one Project from its row or its page as
// `<title>.yaml`, and "Export all" as a zip of what the list's filters match.

const EXPORT_ALL = /^\/api\/projects\/export$/;
const EXPORT_A = new RegExp(`^/api/projects/${PROJECT_A_ID}/export$`);

test("exports one project from its row on the projects list", async ({
  page,
  api,
  open,
}) => {
  await open("/projects");

  const download = page.waitForEvent("download");
  await page.getByTestId("export-project").click();

  expect((await download).suggestedFilename()).toBe("Project A.yaml");
  expect(api.callsTo("GET", EXPORT_A).map(({ status }) => status)).toEqual([
    200,
  ]);
});

test("exports the project from its page", async ({ page, api, open }) => {
  await open(`/projects/${PROJECT_A_ID}`);

  const download = page.waitForEvent("download");
  await page.getByTestId("project-menu").click();
  await page.getByTestId("project-export").click();

  expect((await download).suggestedFilename()).toBe("Project A.yaml");
  expect(api.callsTo("GET", EXPORT_A)).toHaveLength(1);
});

test("exports all projects the search matches, folders included", async ({
  page,
  api,
  open,
}) => {
  await open("/projects");
  await page.getByPlaceholder("Search").fill("Project");
  await expect(page.getByTestId("export-project")).toHaveCount(1);

  const download = page.waitForEvent("download");
  await page.getByTestId("export-all").click();

  expect((await download).suggestedFilename()).toBe(
    "piper-projects-2026-01-02.zip",
  );
  const [call] = api.callsTo("GET", EXPORT_ALL);
  expect(call.query.get("search")).toBe("Project");
  expect(call.query.has("ungrouped")).toBe(false);
  expect(call.query.has("cursor")).toBe(false);
});

test("disables Export all when the filters match no project", async ({
  page,
  open,
}) => {
  await open("/projects");
  await expect(page.getByTestId("export-all")).toBeEnabled();

  await page.getByPlaceholder("Search").fill("nothing like this");

  await expect(page.getByTestId("export-project")).toHaveCount(0);
  await expect(page.getByTestId("export-all")).toBeDisabled();
});

test("shows why an export failed", async ({
  page,
  api,
  open,
  allowConsoleErrors,
}) => {
  allowConsoleErrors(/status of 404/, /Process HTTP error 404/);
  api.override("GET", EXPORT_A, { status: 404, text: "Project not found" });
  await open("/projects");

  await page.getByTestId("export-project").click();

  await expect(page.getByRole("alert")).toContainText("Project not found");
});
