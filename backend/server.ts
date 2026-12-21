import env from "utils/env";
import "reflect-metadata";

import api from "app/api";

import { createLogger } from "utils/logger";
import sentry from "app/sentry";
import { Expose, toInstance, toPlain, Type } from "utils/transform";
import assign from "lodash/assign";

import "./api/routes";

import { CAPTCHA_REQUIRED, CAPTCHA_SITE_KEY } from "consts/captcha";
import { GOOGLE_AUTH, loadAppFooter, YANDEX_AUTH } from "consts/ui";
import { writeFile } from "fs/promises";
import { BASE_URL, FRONTEND_ROOT, SITE_URL } from "./consts/core";
import { AppConfig } from "./models/app-config";
import {
  getAuthSettings,
  watchSettingsChanges,
} from "./packages/settings/auth-settings";
import { followLaunchSettings } from "./packages/settings/launch-settings";
import { mountHealth } from "api/health";
import { mongoCheck, requireMongo } from "packages/health/mongo";
import { redisCheck } from "packages/health/redis";
import { frontendApp } from "./api/frontend-app";
import { frontendAssets } from "./api/frontend-assets";
import { closeServer, onShutdown } from "./utils/shutdown";

const logger = createLogger("server");

await requireMongo(logger);

const APP_FOOTER = await loadAppFooter();

export class Prerender {
  @Expose()
  @Type(() => AppConfig)
  config?: AppConfig;

  constructor(defs: Partial<Prerender> = {}) {
    assign(this, defs);
  }
}

// app/server already answers /health and /api/health.
mountHealth(api, { ready: [mongoCheck, redisCheck] }, { alias: false });

api.use(frontendAssets(FRONTEND_ROOT));

api.use(
  frontendApp(FRONTEND_ROOT, async () => {
    const { password, signup, sso } = await getAuthSettings();
    const prerender = toInstance(
      {
        config: {
          captcha: {
            required: CAPTCHA_REQUIRED,
            key: CAPTCHA_SITE_KEY,
          },
          ui: {
            features: [
              ...(password ? ["password_auth"] : []),
              ...(password && signup ? ["signup"] : []),
              ...(GOOGLE_AUTH ? ["google_auth"] : []),
              ...(YANDEX_AUTH ? ["yandex_auth"] : []),
              ...(sso.enabled ? ["oidc_auth"] : []),
            ],
            ...(sso.enabled ? { oidcLabel: sso.label } : {}),
            appFooter: APP_FOOTER,
          },
          baseUrl: BASE_URL,
          siteUrl: SITE_URL,
        },
      },
      Prerender
    );
    return toPlain(prerender);
  })
);

process.on("uncaughtException", (error) => {
  logger.error("Uncaught exception");
  logger.error(error);
  sentry.captureException(error);
});

process.on("unhandledRejection", (reason, _promise) => {
  logger.error("Unhandled rejection");
  logger.error(reason);
  sentry.captureException(reason);
});

export const PORT =
  (() => {
    const port = env["SERVER_PORT"];
    if (port) {
      return parseInt(port);
    }
    return 0;
  })() || 80;

await watchSettingsChanges();
await followLaunchSettings();

const server = api.listen(PORT, () => {
  logger.debug("Server is running");
});
onShutdown(logger, () => closeServer(server));

await writeFile("server.pid", `${process.pid}`);
