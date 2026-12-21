import { connectMongo, mongo } from "app/mongo";
import sentry from "app/sentry";
import { secondsToMilliseconds } from "date-fns";
import { createLogger } from "utils/logger";
import { Check } from "./probes";

type Logger = ReturnType<typeof createLogger>;

const SENTRY_FLUSH_TIMEOUT = secondsToMilliseconds(2);

export const mongoCheck: Check = {
  name: "mongo",
  run: () => mongo.db("admin").command({ ping: 1 }),
};

/**
 * Connects to Mongo before the process serves anything, or exits with code 1.
 * A client whose first connect failed never reconnects, and `/livez` still
 * answers, so only a restart brings the process back (#1028).
 */
export async function requireMongo(logger: Logger): Promise<void> {
  try {
    await connectMongo();
  } catch (err) {
    logger.error("Couldn't connect to mongo, exiting");
    logger.error(err);
    sentry.captureException(err);
    await sentry.flush(SENTRY_FLUSH_TIMEOUT);
    process.exit(1);
  }
}
