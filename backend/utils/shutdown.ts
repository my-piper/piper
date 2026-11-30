import { createLogger } from "core-kit/packages/logger";
import { secondsToMilliseconds } from "date-fns";
import { Server } from "http";
import { markShuttingDown } from "packages/health";

type Logger = ReturnType<typeof createLogger>;

export const SHUTDOWN_TIMEOUT = secondsToMilliseconds(30);

/** Stops accepting connections and resolves once in-flight requests end. */
export function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve()))
  );
}

/**
 * On SIGINT or SIGTERM: answer not ready at once, run `stop`, then exit. A
 * `stop` that outlives `timeout` is cut short with exit code 1.
 */
export function onShutdown(
  logger: Logger,
  stop: () => Promise<void>,
  timeout = SHUTDOWN_TIMEOUT
) {
  let shutting = false;
  const shutdown = async (signal: NodeJS.Signals) => {
    if (shutting) {
      return;
    }
    shutting = true;
    logger.info(`Process ${process.pid} received ${signal}, shutting down`);
    markShuttingDown();
    setTimeout(() => {
      logger.warn(`Couldn't stop within ${timeout / 1000}s, exiting`);
      process.exit(1);
    }, timeout);

    let code = 0;
    try {
      await stop();
      logger.info("See you on the flip side! 😉");
    } catch (err) {
      logger.error(err);
      code = 1;
    }
    process.exit(code);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
