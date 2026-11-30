import "core-kit/env";
import "reflect-metadata";

import { createMcpApp } from "api/mcp/server";
import { MCP_PORT } from "consts/mcp";
import { createLogger } from "core-kit/packages/logger";
import { mongoCheck } from "packages/health/mongo";
import { redisCheck } from "packages/health/redis";
import { closeServer, onShutdown } from "utils/shutdown";

const logger = createLogger("mcp");

// tool listing reads Mongo, launching and waiting read Redis
const server = createMcpApp(undefined, {
  ready: [mongoCheck, redisCheck],
}).listen(MCP_PORT, () => {
  logger.info(`MCP server is listening on ${MCP_PORT}`);
});

// Calls waiting for their launch get the shutdown timeout (30 s) to answer;
// their launches go on either way.
onShutdown(logger, async () => {
  const closing = closeServer(server);
  server.closeIdleConnections();
  await closing;
});
