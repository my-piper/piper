import { createClient } from "@redis/client";
import { createLogger } from "utils/logger";
import { redactCredentials } from "utils/url";
import { closeOnShutdown } from "utils/shutdown";
import { watchConnection } from "./connection";
import { REDIS_PASSWORD, REDIS_URL } from "./consts";

const logger = createLogger("redis");

const redis = createClient({ url: REDIS_URL, password: REDIS_PASSWORD });
watchConnection(redis, logger);
logger.info(`Connect to redis ${redactCredentials(REDIS_URL)}`);
await redis.connect();

// quit() waits for the reply, which never comes while Redis is down
closeOnShutdown("redis", async () => {
  if (redis.isReady) {
    await redis.quit();
  } else if (redis.isOpen) {
    await redis.disconnect();
  }
});

export default redis;
