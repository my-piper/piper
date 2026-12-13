import { createLogger } from "utils/logger";
import subDays from "date-fns/subDays";
import { clearLaunches } from "packages/launches/clear-launches";
import { syncClickhouseRetention } from "packages/launches/clickhouse-retention";
import { loadLaunchSettings } from "packages/settings/launch-settings";

const logger = createLogger("clear-launches");

/**
 * Applies the Launch retention (ADR 0024): deletes the Launches it no longer
 * keeps and brings the ClickHouse detail tables' TTL in line with it.
 */
export async function cleanLaunches() {
  const { keepDays } = await loadLaunchSettings();
  const deleted = await clearLaunches(subDays(new Date(), keepDays));
  logger.info(`Cleared ${deleted} launches older than ${keepDays} days`);
  await syncClickhouseRetention(keepDays);
}
