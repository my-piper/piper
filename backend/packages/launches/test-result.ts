import { queues } from "app/queues";
import type { LaunchRunStatus } from "models/launch-run";
import { createLogger } from "utils/logger";

const logger = createLogger("test-result");

/**
 * Plans the verdict on the Test Case a Launch ran (ADR 0040). A failing plan
 * is logged and not awaited by the caller's other effects: the sweep of Test
 * Runs plans it again for a Launch that ended.
 */
export function planTestResult(launch: string, status?: LaunchRunStatus): void {
  Promise.resolve()
    .then(() =>
      queues.launches.testResult.plan({ launch, ...(status && { status }) })
    )
    .catch((e: unknown) =>
      logger.error(e, `Can't plan the test result of launch ${launch}`)
    );
}
