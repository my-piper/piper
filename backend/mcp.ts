import "core-kit/env";
import "reflect-metadata";

import { createMcpApp } from "api/mcp/server";
import { MCP_PORT } from "consts/mcp";
import { createLogger } from "core-kit/packages/logger";
import http from "http";

const logger = createLogger("mcp");

// waiting calls get this long to answer before the process exits anyway;
// their launches go on either way
const SHUTDOWN_GRACE = 30_000;

const server = http.createServer(createMcpApp());

server.listen(MCP_PORT, () => {
  logger.info(`MCP server is listening on ${MCP_PORT}`);
});

let shutting = false;

async function shutdown() {
  if (shutting) {
    return;
  }
  shutting = true;
  logger.debug("Graceful shutdown");
  setTimeout(() => {
    logger.warn(`Couldn't close server within ${SHUTDOWN_GRACE} ms, exiting.`);
    process.exit(1);
  }, SHUTDOWN_GRACE).unref();

  await new Promise<void>((done) => {
    server.close((err) => {
      if (err) {
        logger.error(err);
      }
      done();
    });
    server.closeIdleConnections();
  });

  logger.info("See you");
  process.exit(0);
}

process.on("SIGINT", (signal) => {
  logger.info(`Our process ${process.pid} has been interrupted ${signal}`);
  void shutdown();
});

process.on("SIGTERM", (signal) => {
  logger.info(`Our process ${process.pid} received a SIGTERM signal ${signal}`);
  void shutdown();
});
