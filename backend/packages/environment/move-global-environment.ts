import {
  GLOBAL_ENVIRONMENT_KEY,
  LEGACY_GLOBAL_ENVIRONMENT_KEY,
} from "consts/redis";
import type { Logger } from "utils/logger";
import redis from "app/redis";
import { readLegacyGlobalEnvironment } from "./global-environment-store";

/**
 * One-off move of the Global Environment from its legacy key to its own
 * (#1055). Run it once every process runs the new code: until then an old
 * process still reads and writes the legacy key. When both keys exist, neither
 * is touched: the operator compares them (`env`) and removes the stale one.
 * With `dryRun`, only reports what would change.
 */
export async function moveGlobalEnvironment(
  dryRun: boolean,
  logger: Logger
): Promise<void> {
  const legacy = await readLegacyGlobalEnvironment();
  if (legacy === null) {
    logger.info(`Nothing at "${LEGACY_GLOBAL_ENVIRONMENT_KEY}" to move`);
    return;
  }
  if ((await redis.get(GLOBAL_ENVIRONMENT_KEY)) !== null) {
    logger.warn(
      `Both "${LEGACY_GLOBAL_ENVIRONMENT_KEY}" and "${GLOBAL_ENVIRONMENT_KEY}" are set; moved nothing`
    );
    return;
  }
  logger.info(
    `Move "${LEGACY_GLOBAL_ENVIRONMENT_KEY}" to "${GLOBAL_ENVIRONMENT_KEY}"`
  );
  if (dryRun) {
    return;
  }
  await redis
    .multi()
    .set(GLOBAL_ENVIRONMENT_KEY, legacy)
    .del(LEGACY_GLOBAL_ENVIRONMENT_KEY)
    .exec();
}
