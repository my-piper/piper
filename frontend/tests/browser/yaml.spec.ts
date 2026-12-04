import { Page } from "@playwright/test";
import { Plain, PROJECT_A_ID } from "../fixtures/plain";
import { dismissDialog, expect, expectSaved, test } from "./support/test";

// Monaco renders spaces as U+00A0; anchors keep nested lines from matching.
const topLevel = (text: string) =>
  new RegExp(
    `^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[ \u00a0]")}$`,
  );

/** Replaces one top-level Monaco line, found by its exact text, by typing. */
async function replaceLine(page: Page, current: string, text: string) {
  const lines = page.locator(".monaco-editor .view-lines").first();
  await lines.locator(".view-line", { hasText: topLevel(current) }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.type(text);
  await expect(
    lines.locator(".view-line", { hasText: topLevel(text) }),
  ).toHaveCount(1);
}

test("edits YAML in Monaco, rejects invalid input, then applies a valid edit", async ({
  page,
  open,
  api,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}/yaml`);
  await expect(
    page.locator(".monaco-editor .view-line", { hasText: "name: Small graph" }),
  ).toHaveCount(1);
  const save = page.getByRole("button", { name: "Save" });

  await replaceLine(page, "name: Small graph", "name: Broken: yaml");
  await save.click();
  await expect(page.locator("tui-dialog")).toContainText(
    "Nested mappings are not allowed",
  );
  await dismissDialog(page);
  await replaceLine(page, "name: Broken: yaml", "name: YAML graph");
  await replaceLine(page, "version: 1", "version: wrong");
  await save.click();
  await expect(page.locator("tui-dialog")).toContainText(
    "Pipeline schema invalid",
  );
  await dismissDialog(page);
  expect(api.callsTo("PATCH", /\/patch\//)).toEqual([]);

  await replaceLine(page, "version: wrong", "version: 1");
  await save.click();
  await expect(page.locator("tui-dialog")).toHaveCount(0);
  await page.getByRole("link", { name: "Canvas" }).click();

  await expect(page.getByTestId("node-node_one")).toBeVisible();
  await expect(page.getByTestId("node-node_two")).toBeVisible();
  await expectSaved(page);
  const pipeline = api.projects.get(PROJECT_A_ID)["pipeline"] as Plain;
  expect(pipeline["name"]).toBe("YAML graph");
  expect(pipeline["version"]).toBe(1);
  expect(Object.keys(pipeline["nodes"] as Plain)).toEqual([
    "node_one",
    "node_two",
  ]);
  await page.reload();
  await expect(page.getByTestId("project-name")).toHaveValue("YAML graph");
});

test("turns Save off while the YAML editor is empty", async ({
  page,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}/yaml`);
  await expect(
    page.locator(".monaco-editor .view-line", { hasText: "name: Small graph" }),
  ).toHaveCount(1);
  const save = page.getByRole("button", { name: "Save" });
  await expect(save).toBeEnabled();
  // Monaco tells the form about the change from its own listener
  const setText = (text: string) =>
    page.evaluate((value) => {
      const { monaco } = window as unknown as {
        monaco: { editor: { getEditors(): { setValue(v: string): void }[] } };
      };
      monaco.editor.getEditors()[0].setValue(value);
    }, text);

  await setText("");

  await expect(save).toBeDisabled();

  await setText("name: Typed graph");

  await expect(save).toBeEnabled();
});
