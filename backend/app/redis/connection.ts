import sentry from "app/sentry";
import { EventEmitter } from "events";
import { Logger } from "utils/logger";

/**
 * Logs a Redis client's connection errors and lets it reconnect on its own:
 * `/readyz` reports the outage, the process keeps running. An outage is
 * reported to Sentry and logged as an error once, the retries after it at
 * debug, until the client is ready again.
 */
export function watchConnection(client: EventEmitter, logger: Logger) {
  let down = false;
  client.on("error", (err: Error) => {
    if (down) {
      logger.debug(`Still disconnected: ${err.message}`);
      return;
    }
    down = true;
    logger.error(`Connection lost, reconnecting: ${err.message}`);
    sentry.captureException(err);
  });
  client.on("ready", () => {
    if (down) {
      down = false;
      logger.info("Reconnected");
    }
  });
}
