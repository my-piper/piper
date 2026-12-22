import { watchConnection } from "app/redis/connection";
import { Redis } from "ioredis";
import { createLogger } from "utils/logger";
import { closeOnShutdown } from "utils/shutdown";
import {
  BULL_REDIS_DB,
  BULL_REDIS_HOST,
  BULL_REDIS_KEEP_ALIVE,
  BULL_REDIS_PORT,
  BULL_REDIS_SOCKET_TIMEOUT,
} from "./consts";

const logger = createLogger("queues");
logger.info(`Connect to redis ${BULL_REDIS_HOST}`);

const redis = new Redis({
  host: BULL_REDIS_HOST,
  port: BULL_REDIS_PORT,
  db: BULL_REDIS_DB,
  keepAlive: BULL_REDIS_KEEP_ALIVE,
  socketTimeout: BULL_REDIS_SOCKET_TIMEOUT,
  maxRetriesPerRequest: null,
});
watchConnection(redis, logger);

closeOnShutdown("bull_redis", async () => {
  if (redis.status === "ready") {
    await redis.quit();
  } else if (redis.status !== "end") {
    redis.disconnect();
  }
});

export default redis;
