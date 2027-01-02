import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// The SLA (#1180): set from the Stats tab through the project's settings
// dialog, it judges the same Launches at once.

const STATS = new RegExp(`^/api/projects/${PROJECT_A_ID}/stats$`);

function stats(overrides: object = {}) {
  return {
    status: 200,
    json: {
      period: "24h",
      runs: 4,
      succeeded: 4,
      failed: 0,
      interrupted: 0,
      successRate: 1,
      avgDurationMs: 100000,
      lastRunAt: new Date().toISOString(),
      p50DurationMs: 90000,
      p95DurationMs: 190000,
      maxDurationMs: 190000,
      avgQueuedMs: 250,
      sla: null as object | null,
      slaBreaches: [] as object[],
      daily: [] as object[],
      hourly: [] as object[],
      nodes: [] as object[],
      ...overrides,
    },
  };
}

test("sets an SLA from the Stats tab and shows its breaches", async ({
  page,
  api,
  open,
}) => {
  api.override("GET", STATS, stats());
  await open(`/projects/${PROJECT_A_ID}/stats`);
  await expect(page.getByTestId("stats-sla")).toContainText("Not set");

  await page.getByTestId("stats-set-sla").click();
  await page.getByTestId("project-sla-minutes").fill("2");
  api.override(
    "GET",
    STATS,
    stats({
      sla: { seconds: 120, launches: 4, breaches: 1 },
      slaBreaches: [
        {
          launch: "launch_slow",
          deploy: "owner/api",
          launchedAt: new Date().toISOString(),
          durationMs: 190000,
        },
      ],
    }),
  );
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByTestId("stats-sla-percent")).toHaveText("75%");
  await expect(page.getByTestId("stats-breaches")).toContainText("1m 10s");
  expect(api.projects.get(PROJECT_A_ID)!["slaSeconds"]).toBe(120);
});
