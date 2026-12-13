import { createLogger } from "utils/logger";
import subDays from "date-fns/subDays";
import { clearLaunches } from "packages/launches/clear-launches";

const MAX_STORE_LAUNCH_DAYS = (() => {
  const value = process.env["MAX_STORE_LAUNCH_DAYS"];
  if (value) {
    return parseInt(value);
  }
  return 7;
})();

const logger = createLogger("clear-launches");

export async function cleanLaunches() {
  const deleted = await clearLaunches(
    subDays(new Date(), MAX_STORE_LAUNCH_DAYS)
  );
  logger.info(`Cleared ${deleted} launches`);
}
