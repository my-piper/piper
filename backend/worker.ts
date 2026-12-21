import "reflect-metadata";

import { Command } from "commander";
import { createLogger } from "utils/logger";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import sentry from "app/sentry";
import { FatalError } from "types/errors";
import { secondsToMilliseconds } from "date-fns";
import express from "express";
import { Server } from "http";
import { queuesRunning } from "packages/health";
import { mongoCheck, requireMongo } from "packages/health/mongo";
import { redisCheck } from "packages/health/redis";
import { closeServer, onShutdown } from "utils/shutdown";
import { mountHealth } from "./api/health";
import { streams } from "./app/streams";
import { Queue, Workers } from "./workers";
import { followLaunchSettings } from "packages/settings/launch-settings";

// The composition root of the workers (ADR 0013): starts the queues of the
// workers selected with -w (see workers.ts), the streams and health checks.

const logger = createLogger("worker");

await requireMongo(logger);

await streams.pipeline.messages.connect();
await streams.pipeline.metrics.outputs.connect();
await streams.pipeline.metrics.finished.connect();
await streams.pipeline.errors.connect();
await streams.pipeline.runs.nodes.connect();
await streams.pipeline.runs.launches.connect();
await streams.pipeline.runs.executions.connect();
await followLaunchSettings();

const program = new Command();
program
  .option("-w, --workers <items...>")
  .option("-h, --health")
  .parse(process.argv);

const options = program.opts<{
  workers: string[];
  health: boolean;
}>();
const workers = options.workers || Workers.keys();

const processing = new Map<string, Queue>();
for (const id of workers) {
  const worker = Workers.get(id);
  if (!worker) {
    throw new FatalError(`Worker ${id} not found`);
  }

  for (const [id, queue] of worker.queues) {
    logger.info(`Start processing queue: ${id}`);
    await queue.start();
    processing.set(id, queue);
  }
}

let health: Server | null = null;
const GRACEFUL_SHUTDOWN_TIMEOUT = secondsToMilliseconds(120);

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

onShutdown(
  logger,
  async () => {
    await Promise.all(
      [...processing].map(([id, { queue }]) => {
        logger.info(`Closing queue ${id}`);
        return queue.close();
      })
    );
    logger.info("Queues are closed");

    if (health) {
      await closeServer(health);
      logger.info("Health check has stopped");
    }
  },
  GRACEFUL_SHUTDOWN_TIMEOUT
);

logger.info("Worker is running");

if (options.health) {
  const app = express();
  mountHealth(app, {
    live: [
      queuesRunning(() => [...processing.values()].map(({ queue }) => queue)),
    ],
    ready: [mongoCheck, redisCheck],
  });
  // the worker's own metrics, scraped from every replica
  workerMetrics.collectDefaults();
  app.get("/metrics", async (_req, res) => {
    try {
      const body = await workerMetrics.render();
      res.set("Content-Type", workerMetrics.contentType);
      res.send(body);
    } catch (err) {
      logger.error(err);
      res.status(500).send(err.message);
    }
  });
  const PORT =
    (() => {
      const port = process.env["WORKER_PORT"];
      if (port) {
        return parseInt(port);
      }
      return 0;
    })() || 80;

  health = app.listen(PORT, () => logger.info("Health check is running"));
}
