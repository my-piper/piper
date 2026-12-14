import { createLogger } from "utils/logger";
import { sweepLaunches } from "packages/launches/sweep-launches";
import { loadLaunchSettings } from "packages/settings/launch-settings";

const logger = createLogger("sweep-launches");

/** Archives what archiving missed and ends abandoned Launches (ADR 0025). */
export async function sweepLaunchesTask() {
  const { keepDays } = await loadLaunchSettings();
  const { unarchived, abandoned, orphaned } = await sweepLaunches(keepDays);
  logger.info(
    `Planned ${unarchived} archives, ended ${abandoned} abandoned launches, dropped the Nodes of ${orphaned} deleted ones`
  );
}
