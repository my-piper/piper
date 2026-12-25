import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

test.describe("as admin", () => {
  test.use({ signedInAs: "admin" });

  test("counts drafts in the rail and names both numbers in hints", async ({
    page,
    open,
    api,
  }) => {
    api.drafts = [
      {
        _id: "user_owner_project-a-v1",
        prefix: "user_owner",
        slug: "project-a-v1",
        whatIsChanged: "Shorter summaries",
        draftedBy: { _id: "user_owner", name: "Olga Owner" },
        draftedAt: "2025-06-02T00:00:00.000Z",
        project: { _id: PROJECT_A_ID, title: "Project A" },
      },
    ];
    await open("/projects");

    await expect(page.getByTestId("count-drafts")).toHaveText("1");
    await page.getByTestId("nav-projects").hover();
    await expect(page.locator("tui-hint")).toHaveText("Pipelines · 1");
    await page.getByTestId("sidebar-toggle").click();
    await expect(page.getByTestId("count-projects")).toHaveText("1");
    await expect(page.getByTestId("count-drafts")).toBeInViewport({ ratio: 1 });
  });
});

test("counts a new project at once", async ({ page, open }) => {
  await open("/projects");
  await page.getByTestId("sidebar-toggle").click();
  await expect(page.getByTestId("count-projects")).toHaveText("1");
  await page.getByTestId("new-project").click();
  const title = page.getByRole("dialog").getByTestId("project-title");
  await title.fill("Fresh project");
  await title.press("Enter");

  await expect(page).toHaveURL(/\/projects\/project_new_\d+/);
  await expect(page.getByTestId("count-projects")).toHaveText("2");
});

test("shows the number in the phone drawer", async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open("/projects");

  await page.getByTestId("navigation-drawer").click();

  await expect(page.getByTestId("count-projects")).toHaveText("1");
  await expect(
    page
      .getByRole("option", { name: "Pipelines, 1" })
      .or(page.getByRole("link", { name: "Pipelines, 1" })),
  ).toBeVisible();
});
