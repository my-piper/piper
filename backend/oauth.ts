import env from "core-kit/env";
import "reflect-metadata";

import { createLogger } from "core-kit/packages/logger";
import { mountHealth } from "api/health";
import oauth from "api/oauth";
import { mongoCheck } from "packages/health/mongo";
import { redisCheck } from "packages/health/redis";
import { watchSettingsChanges } from "packages/settings/auth-settings";
import { closeServer, onShutdown } from "utils/shutdown";

const logger = createLogger("oauth");

const PORT =
  (() => {
    const port = env["OAUTH_PORT"];
    if (port) {
      return parseInt(port);
    }
    return 0;
  })() || 80;

// core-kit's server already answers /health.
mountHealth(oauth, { ready: [mongoCheck, redisCheck] }, { alias: false });

await watchSettingsChanges();

const server = oauth.listen(PORT, () => {
  logger.debug("Server is running");
});
onShutdown(logger, () => closeServer(server));
