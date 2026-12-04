import { PROJECT_A_ID } from "../fixtures/plain";
import { expect, test } from "./support/test";

// The Stats tab (#683): the page is OnPush and loads its stats and calls in
// resources, so a period picked in the real app has to render its answer.

const STATS = new RegExp(`^/api/projects/${PROJECT_A_ID}/stats$`);
const CALLS = new RegExp(`^/api/projects/${PROJECT_A_ID}/stats/calls$`);

test("shows a period without runs, then the runs of another period", async ({
  page,
  api,
  open,
}) => {
  await open(`/en/projects/${PROJECT_A_ID}/stats`);

  await expect(page.getByTestId("stats-empty")).toHaveText(
    "No finished runs in this period.",
  );
  await expect(page.getByTestId("calls-empty")).toHaveText(
    "No calls to Deploys recorded.",
  );
  await expect(page.getByTestId("stats-period-30d")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  api.override("GET", STATS, {
    status: 200,
    json: {
      period: "7d",
      runs: 4,
      succeeded: 3,
      failed: 1,
      interrupted: 0,
      successRate: 0.75,
      avgDurationMs: 1500,
      lastRunAt: new Date().toISOString(),
      p50DurationMs: 1200,
      p95DurationMs: 3000,
      maxDurationMs: 3100,
      avgQueuedMs: 250,
      daily: [],
      hourly: [],
      nodes: [],
    },
  });
  await page.getByTestId("stats-period-7d").click();

  await expect(page.getByTestId("stats-runs")).toHaveText("4");
  await expect(page.getByTestId("stats-success-rate")).toHaveText("75%");
  await expect(page.locator("[data-testid=stats-daily] .day")).toHaveCount(7);
  await expect(page.getByTestId("stats-period-7d")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByTestId("stats-calls-caption")).toHaveText(
    "last 7 days",
  );
  const periods = (pattern: RegExp) =>
    api.callsTo("GET", pattern).map(({ status }) => status);
  expect(periods(STATS)).toEqual([200, 200]);
  expect(periods(CALLS)).toEqual([200, 200]);
});
