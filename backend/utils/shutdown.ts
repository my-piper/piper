import { createLogger } from "utils/logger";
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

type Closer = { name: string; close: () => Promise<void> };
const closers: Closer[] = [];

/**
 * Closes a client (Redis, …) on SIGINT or SIGTERM, after the entrypoint's own
 * `stop`: a client module registers itself when imported, so each process
 * closes exactly the clients it opened.
 */
export function closeOnShutdown(name: string, close: () => Promise<void>) {
  closers.push({ name, close });
}

/** Runs the registered closers in parallel; a failing one doesn't stop the rest. */
export async function closeClients(logger: Logger): Promise<boolean> {
  const results = await Promise.allSettled(closers.map(({ close }) => close()));
  let closed = true;
  results.forEach((result, i) => {
    if (result.status === "rejected") {
      logger.error(`Couldn't close ${closers[i].name}: ${result.reason}`);
      closed = false;
    }
  });
  return closed;
}

/**
 * On SIGINT or SIGTERM: answer not ready at once, run `stop`, then exit. A
 * `stop` that outlives `timeout` is cut short with exit code 1. The clients
 * registered with `closeOnShutdown` are closed after `stop`.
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
      if (!(await closeClients(logger))) {
        code = 1;
      }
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
