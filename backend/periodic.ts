import env from "utils/env";
import "reflect-metadata";

import { mountHealth } from "api/health";
import bottleneck from "bottleneck";
import { createLogger } from "utils/logger";
import sentry from "app/sentry";
import express from "express";
import { Ticks } from "packages/health";
import { mongoCheck, requireMongo } from "packages/health/mongo";
import { redisCheck } from "packages/health/redis";
import { closeServer, onShutdown } from "utils/shutdown";
import { NODE_ENV } from "./consts/core";
import { checkPackagesUpdates } from "./periodic/check-packages-updates";
import { cleanLaunches } from "./periodic/clear-launches";
import { sweepLaunchesTask } from "./periodic/sweep-launches";
import { sweepTestRunsTask } from "./periodic/sweep-test-runs";

const logger = createLogger("periodic");

await requireMongo(logger);

function everyMin(mins: number) {
  return mins * 60 * 1000;
}

const ticks = new Ticks();
const limiters: bottleneck[] = [];
const timers: NodeJS.Timeout[] = [];

function schedule(name: string, task: () => Promise<void>, interval: number) {
  ticks.register(name, interval);
  const limiter = new bottleneck({
    maxConcurrent: 1,
    minTime: interval,
  });
  limiters.push(limiter);

  const queue = () => {
    limiter
      .schedule(task)
      .catch((e) => {
        if (NODE_ENV === "production") {
          sentry.captureException(e);
        }
        logger.error(e);
      })
      // a failed run still finished: liveness only looks for stuck tasks
      .finally(() => ticks.tick(name));
  };

  timers.push(
    setTimeout(() => {
      timers.push(
        setInterval(async () => {
          if ((await limiter.running()) <= 5) {
            queue();
          }
        }, interval)
      );
    }, Math.random() * 30000)
  );
}

schedule("clean_launches", cleanLaunches, everyMin(5));
schedule("sweep_launches", sweepLaunchesTask, everyMin(5));
schedule("sweep_test_runs", sweepTestRunsTask, everyMin(5));
schedule("check_packages_updates", checkPackagesUpdates, everyMin(5));

const app = express();
app.disable("x-powered-by");
mountHealth(app, { live: [ticks.check], ready: [mongoCheck, redisCheck] });

const PORT =
  (() => {
    const port = env["PERIODIC_PORT"];
    if (port) {
      return parseInt(port);
    }
    return 0;
  })() || 80;

const server = app.listen(PORT, () => {
  logger.debug("Health check is running");
});

onShutdown(logger, async () => {
  // clearTimeout clears intervals too
  timers.forEach((timer) => clearTimeout(timer));
  await Promise.all(
    limiters.map((limiter) => limiter.stop({ dropWaitingJobs: true }))
  );
  await closeServer(server);
});
