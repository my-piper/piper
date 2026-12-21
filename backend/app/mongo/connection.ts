import sentry from "app/sentry";
import { secondsToMilliseconds } from "date-fns";
import { Logger } from "utils/logger";

const FLUSH_TIMEOUT = secondsToMilliseconds(2);

type Connectable = { connect: () => Promise<unknown> };

/**
 * Makes the client's first connection, or ends the process. The driver
 * reconnects by itself after a first connect has succeeded, but a client
 * whose first connect failed stays closed: every later call throws
 * `MongoTopologyClosedError`. So the failure is logged, sent to Sentry and
 * the process exits with code 1 for the orchestrator to start a fresh one.
 */
export async function connectOrExit(
  client: Connectable,
  logger: Logger,
  exit: (code: number) => void = process.exit
) {
  try {
    await client.connect();
  } catch (err) {
    logger.error(`Couldn't connect, exiting: ${err}`);
    sentry.captureException(err);
    await sentry.flush(FLUSH_TIMEOUT);
    exit(1);
  }
}
