import { createLogger } from "utils/logger";
import subDays from "date-fns/subDays";
import { clearLaunches } from "packages/launches/clear-launches";
import { syncSnapshotRetention } from "packages/launches/pipeline-snapshots";
import { syncClickhouseRetention } from "packages/launches/clickhouse-retention";
import { loadLaunchSettings } from "packages/settings/launch-settings";

const logger = createLogger("clear-launches");

/**
 * Applies the Launch retention (ADR 0024): deletes the Launches it no longer
 * keeps, and brings the TTL of the pipeline snapshots (ADR 0027) and of the
 * ClickHouse detail tables in line with it.
 */
export async function cleanLaunches() {
  const { keepDays } = await loadLaunchSettings();
  const cutoff = subDays(new Date(), keepDays);
  const deleted = await clearLaunches(cutoff);
  logger.info(`Cleared ${deleted} launches older than ${keepDays} days`);
  await syncSnapshotRetention(keepDays);
  await syncClickhouseRetention(keepDays);
}
