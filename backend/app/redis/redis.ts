import { createClient } from "@redis/client";
import sentry from "app/sentry";
import { createLogger } from "utils/logger";
import { redactCredentials } from "utils/url";
import { closeOnShutdown } from "utils/shutdown";
import { watchConnection } from "./connection";
import { REDIS_PASSWORD, REDIS_URL } from "./consts";

const logger = createLogger("redis");

const redis = createClient({ url: REDIS_URL, password: REDIS_PASSWORD });
watchConnection(redis, logger);
logger.info(`Connect to redis ${redactCredentials(REDIS_URL)}`);
// not awaited: a top-level await would let sibling modules evaluate out of
// import order and shuffle the routes they register (#653). Commands queue
// until the client is ready; /readyz holds traffic back until then.
redis.connect().catch((err) => {
  logger.error(err);
  sentry.captureException(err);
});

// quit() waits for the reply, which never comes while Redis is down
closeOnShutdown("redis", async () => {
  if (redis.isReady) {
    await redis.quit();
  } else if (redis.isOpen) {
    await redis.disconnect();
  }
});

export default redis;
