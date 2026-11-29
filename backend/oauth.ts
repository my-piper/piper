import env from "core-kit/env";
import "reflect-metadata";

import { createLogger } from "core-kit/packages/logger";
import oauth from "packages/oauth";
import { watchSettingsChanges } from "packages/settings/auth-settings";

const logger = createLogger("oauth");

const PORT =
  (() => {
    const port = env["OAUTH_PORT"];
    if (port) {
      return parseInt(port);
    }
    return 0;
  })() || 80;

await watchSettingsChanges();

oauth.listen(PORT, () => {
  logger.debug("Server is running");
});
