import env from "core-kit/env";
import "reflect-metadata";

import api from "app/api";

import { createLogger } from "core-kit/packages/logger";
import sentry from "core-kit/packages/sentry";
import { Expose, toInstance, toPlain, Type } from "core-kit/packages/transform";
import express from "express";
import { readFile } from "fs/promises";
import assign from "lodash/assign";
import path from "path";
import { parseURL } from "ufo";

import "./api/artefacts";
// before the locale route below, which still matches the dropped locales
import "./api/legacy-locales";
import "./api/assets";
import "./api/batches";
import "./api/dms";
import "./api/environment";
import "./api/launches";
import "./api/me";
import "./api/messages";
import "./api/node-packages";
import "./api/nodes";
import "./api/pipelines";
import "./api/projects";
import "./api/settings";
import "./api/teams";
import "./api/users";
import "./api/utils";

import "./api/deploys";
import "./packages/debug";

import { CAPTCHA_REQUIRED, CAPTCHA_SITE_KEY } from "consts/captcha";
import { ACTIVATE_ASSISTANT } from "consts/llm";
import { APP_FOOTER, GOOGLE_AUTH, YANDEX_AUTH } from "consts/ui";
import { ALL_LANGUAGES } from "core-kit/packages/locale";
import { writeFile } from "fs/promises";
import { BASE_URL, FRONTEND_ROOT, SITE_URL } from "./consts/core";
import { NO_CACHE_HEADERS, SCP_HEADERS } from "./consts/http";
import { AppConfig } from "./models/app-config";
import {
  getAuthSettings,
  watchSettingsChanges,
} from "./packages/settings/auth-settings";
import { mountHealth } from "api/health";
import { mongoCheck } from "packages/health/mongo";
import { redisCheck } from "packages/health/redis";
import { handle } from "./utils/http";
import { closeServer, onShutdown } from "./utils/shutdown";

const logger = createLogger("server");

export class Prerender {
  @Expose()
  @Type(() => AppConfig)
  config?: AppConfig;

  constructor(defs: Partial<Prerender> = {}) {
    assign(this, defs);
  }
}

// core-kit's server already answers /health and /api/health.
mountHealth(api, { ready: [mongoCheck, redisCheck] }, { alias: false });

const STATIC_FILE_EXT =
  /\.(js|css|png|jpg|jpeg|gif|svg|woff2?|ttf|eot|ico|webp|webm|mp3|mp4|wav|txt|html|json|md)$/;

api.use((req, res, next) => {
  if (STATIC_FILE_EXT.test(req.path)) {
    res.set(SCP_HEADERS);
    return express.static(FRONTEND_ROOT, { etag: false })(req, res, next);
  }
  next();
});

api.get(
  `/:language(${ALL_LANGUAGES.join("|")})/*`,
  handle(() => async ({ originalUrl, params: { language } }, res) => {
    res.set(NO_CACHE_HEADERS);
    res.set(SCP_HEADERS);
    const slug = language.toLowerCase();
    if (language !== slug) {
      const { pathname, search } = parseURL(originalUrl);
      const redirect = pathname.toLocaleLowerCase() + (search || "");
      return res.redirect(301, redirect);
    }

    const index = path.join(
      process.cwd(),
      FRONTEND_ROOT,
      language,
      "index.html"
    );
    let output = await readFile(index, "utf-8");
    const { password, signup, sso } = await getAuthSettings();
    const prerender = toInstance(
      {
        config: {
          assistant: {
            active: ACTIVATE_ASSISTANT,
          },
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
    output = output.replace(
      "PRERENDER = {};",
      `PRERENDER = ${JSON.stringify(toPlain(prerender))}`
    );
    res.send(output);
  })
);
// The app is built in English only, whatever language the visitor prefers.
api.get(
  "/",
  handle(() => async (req, res) => {
    res.set(NO_CACHE_HEADERS);
    res.redirect("/en/");
  })
);
api.get(
  "*",
  handle(() => async ({ originalUrl }, res) => {
    res.set(NO_CACHE_HEADERS);
    res.redirect(`/en${originalUrl}`);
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

const server = api.listen(PORT, () => {
  logger.debug("Server is running");
});
onShutdown(logger, () => closeServer(server));

await writeFile("server.pid", `${process.pid}`);
