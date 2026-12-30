import { createLogger } from "utils/logger";
import { sweepTestRuns } from "packages/tests/test-runs";

const logger = createLogger("sweep-test-runs");

/** Ends what the ends of Launches missed in running Test Runs (ADR 0040). */
export async function sweepTestRunsTask() {
  const { planned, lost } = await sweepTestRuns();
  logger.info(
    `Planned ${planned} test results, failed ${lost} cases whose launch was lost`
  );
}
