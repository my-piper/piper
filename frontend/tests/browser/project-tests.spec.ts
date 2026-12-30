import { PROJECT_A_ID, testCasePlain } from "../fixtures/plain";
import { expect, test } from "./support/test";

// The Tests tab (ADR 0040): a Project's Test Cases, each edited in a dialog
// on its own route.

test("saves a new test case from its dialog and lists it", async ({
  page,
  api,
  open,
}) => {
  await open(`/projects/${PROJECT_A_ID}/tests`);
  await expect(page.getByTestId("test-cases-empty")).toBeVisible();

  await page.getByTestId("test-case-new").click();
  await page.getByTestId("test-case-name").fill("Cats summary");
  await page
    .getByTestId("test-case-input-topic")
    .locator("input, textarea")
    .first()
    .fill("Cats");
  await page
    .getByTestId("test-case-check-result")
    .locator("select")
    .selectOption({ label: "Is produced" });
  await page.getByTestId("test-case-save").click();

  await expect(page.getByTestId("test-case-open")).toHaveText("Cats summary");
  await expect(page.getByTestId("test-case-checks")).toHaveText(
    "result: is produced",
  );
  await expect(page).toHaveURL(new RegExp(`/projects/${PROJECT_A_ID}/tests$`));
  expect(api.testCases).toMatchObject([
    {
      name: "Cats summary",
      inputs: { topic: "Cats" },
      checks: [{ output: "result", kind: "produced" }],
    },
  ]);
});

test("opens a test case with its values, and deletes it after asking", async ({
  page,
  api,
  open,
}) => {
  api.testCases = [
    testCasePlain({
      inputs: { topic: "Cats" },
      checks: [{ output: "result", kind: "produced" }],
    }),
  ];
  await open(`/projects/${PROJECT_A_ID}/tests`);

  await page.getByTestId("test-case-open").click();

  await expect(page.getByTestId("test-case-name")).toHaveValue("Cats summary");
  await expect(
    page
      .getByTestId("test-case-input-topic")
      .locator("input, textarea")
      .first(),
  ).toHaveValue("Cats");

  await page.keyboard.press("Escape");
  await page.getByTestId("test-case-delete").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();

  await expect(page.getByTestId("test-cases-empty")).toBeVisible();
  expect(api.testCases).toEqual([]);
});

test("runs every test case and shows why one failed", async ({
  page,
  api,
  open,
}) => {
  api.testCases = [testCasePlain()];
  api.testVerdict = "failed";
  await open(`/projects/${PROJECT_A_ID}/tests`);
  await expect(page.getByTestId("test-runs-empty")).toBeVisible();

  await page.getByTestId("test-run-all").click();

  await expect(page.getByTestId("test-run-status")).toHaveText("Failed");
  await expect(page.getByTestId("test-run-summary")).toHaveText(
    "0 of 1 passed",
  );
  await expect(page.getByTestId("test-case-verdict")).toHaveText("Failed");
  await expect(page.getByTestId("test-result-error")).toHaveText("Node failed");
  await expect(page.getByTestId("test-check-actual").first()).toHaveText(
    "got A dog barks",
  );
  await expect(page.getByTestId("test-result-launch")).toHaveAttribute(
    "href",
    "/launches/launch_test_0_0",
  );
  expect(api.testRuns).toMatchObject([{ full: true, target: "canvas" }]);
});

test("runs one test case from its row as a partial run", async ({
  page,
  api,
  open,
}) => {
  api.testCases = [testCasePlain()];
  await open(`/projects/${PROJECT_A_ID}/tests`);

  await page.getByTestId("test-case-run").click();

  await expect(page.getByTestId("test-run-status")).toHaveText("Passed");
  await expect(page.getByTestId("test-run-partial")).toBeVisible();
  await expect(page.getByTestId("test-case-verdict")).toHaveText("Passed");
  expect(api.testRuns).toMatchObject([{ full: false }]);
});
