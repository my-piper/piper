import { createLogger } from "utils/logger";
import subDays from "date-fns/subDays";
import { clearLaunches } from "packages/launches/clear-launches";
import { clearPipelineSnapshots } from "packages/launches/pipeline-snapshots";
import { syncClickhouseRetention } from "packages/launches/clickhouse-retention";
import { loadLaunchSettings } from "packages/settings/launch-settings";

const logger = createLogger("clear-launches");

/**
 * Applies the Launch retention (ADR 0024): deletes the Launches it no longer
 * keeps and the pipeline snapshots none of the others uses (ADR 0027), and
 * brings the ClickHouse detail tables' TTL in line with it.
 */
export async function cleanLaunches() {
  const { keepDays } = await loadLaunchSettings();
  const cutoff = subDays(new Date(), keepDays);
  const deleted = await clearLaunches(cutoff);
  logger.info(`Cleared ${deleted} launches older than ${keepDays} days`);
  const snapshots = await clearPipelineSnapshots(cutoff);
  logger.info(`Cleared ${snapshots} pipeline snapshots no launch uses`);
  await syncClickhouseRetention(keepDays);
}
