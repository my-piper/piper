import { PROJECT_A_ID, suggestionPlain } from "../fixtures/plain";
import { expect, test } from "./support/test";

// The Suggestions tab (#1073) shows only while there is something to suggest,
// and its nodes open on the canvas.

const SUGGESTIONS = new RegExp(`^/api/projects/${PROJECT_A_ID}/suggestions$`);

test("opens the suggestions from their tab and a node from its row", async ({
  page,
  api,
  open,
}) => {
  api.override("GET", SUGGESTIONS, {
    status: 200,
    json: {
      days: 7,
      suggestions: [
        suggestionPlain(),
        suggestionPlain({
          node: "node_two",
          current: "protracted",
          suggested: "regular",
          reason: "fast",
          currentLimitMs: 300_000,
          suggestedLimitMs: 20_000,
          calls: 1_240,
          timeouts: 0,
          maxDurationMs: 900,
        }),
      ],
    },
  });
  await open(`/projects/${PROJECT_A_ID}`);

  await page.getByTestId("more-sections").click();
  await page.getByTestId("section-suggestions").click();

  await expect(page.getByTestId("suggestion")).toHaveCount(2);
  await expect(page).toHaveURL(/\/suggestions$/);
  await expect(page.getByTestId("suggestion-type").first()).toHaveText(
    /Regular\s*→\s*Deferred/,
  );

  await page.getByRole("link", { name: "Generate text" }).click();

  await expect(page).toHaveURL(/\(right:nodes\/node_one\)$/);
});

test("has no tab without suggestions, and says so at its address", async ({
  page,
  open,
}) => {
  await open(`/projects/${PROJECT_A_ID}/suggestions`);

  await expect(page.getByTestId("suggestions-empty")).toBeVisible();
  await expect(page.getByTestId("section-suggestions")).toHaveCount(0);
});

test("keeps the open tab marked when the Suggestions tab comes and goes", async ({
  page,
  api,
  open,
}) => {
  const suggest = (suggestions: object[]) =>
    api.override("GET", SUGGESTIONS, {
      status: 200,
      json: { days: 7, suggestions },
    });
  const active = page.getByTestId("project-sections").locator("._active");
  suggest([suggestionPlain()]);
  // wide enough for every tab, the Suggestions one included
  await page.setViewportSize({ width: 1680, height: 900 });

  await open(`/projects/${PROJECT_A_ID}/yaml`);

  await expect(page.getByTestId("section-suggestions")).toBeVisible();
  await expect(active).toHaveText(/YAML/);

  suggest([]);
  await page.getByTestId("project-name").fill("Renamed graph");

  await expect(page.getByTestId("section-suggestions")).toHaveCount(0);
  await expect(active).toHaveText(/YAML/);
});
