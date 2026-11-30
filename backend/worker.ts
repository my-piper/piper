import "reflect-metadata";

import { Command } from "commander";
import { createLogger } from "core-kit/packages/logger";
import { JobsQueue } from "core-kit/packages/queue";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import redis from "core-kit/packages/redis";
import sentry from "core-kit/packages/sentry";
import { FatalError } from "core-kit/types/errors";
import { secondsToMilliseconds } from "date-fns";
import express from "express";
import { Server } from "http";
import { queuesRunning } from "packages/health";
import { mongoCheck } from "packages/health/mongo";
import { redisCheck } from "packages/health/redis";
import { closeServer, onShutdown } from "utils/shutdown";
import { mountHealth } from "./api/health";
import { queues } from "./app/queues";
import { streams } from "./app/streams";

// The composition root of the workers (ADR 0013): job modules only export
// their handlers, and each queue is bound to its handler here.
type Queue = {
  queue: JobsQueue<unknown>;
  start: () => Promise<void>;
};

type Worker = {
  queues: Map<string, Queue>;
};

type Handlers<T> = Parameters<JobsQueue<T>["process"]>;

// Loads the job module only when its queue is processed by this worker.
function consume<T>(
  queue: JobsQueue<T>,
  load: () => Promise<Handlers<T>>
): Queue {
  return {
    queue: queue as JobsQueue<unknown>,
    start: async () => {
      queue.process(...(await load()));
    },
  };
}

async function processNode(): Promise<Handlers<ProcessNodeJob>> {
  const [{ processNode }, { processNodeError }] = await Promise.all([
    import("./jobs/process-node/process-node-handler"),
    import("./jobs/process-node/process-node-error"),
  ]);
  return [processNode, processNodeError];
}

const Workers = new Map<string, Worker>([
  [
    "process_rapid_nodes",
    {
      queues: new Map([
        [
          "process_rapid_nodes",
          consume(queues.nodes.process.rapid, processNode),
        ],
      ]),
    },
  ],
  [
    "process_regular_nodes",
    {
      queues: new Map([
        [
          "process_regular_nodes",
          consume(queues.nodes.process.regular, processNode),
        ],
      ]),
    },
  ],
  [
    "process_deferred_nodes",
    {
      queues: new Map([
        [
          "process_deferred_nodes",
          consume(queues.nodes.process.deferred, processNode),
        ],
      ]),
    },
  ],
  [
    "process_protracted_nodes",
    {
      queues: new Map([
        [
          "process_protracted_nodes",
          consume(queues.nodes.process.protracted, processNode),
        ],
      ]),
    },
  ],
  [
    "run_launches",
    {
      queues: new Map([
        [
          "run_launches",
          consume(queues.launches.run, async () => [
            (await import("./jobs/run-launch")).runLaunch,
          ]),
        ],
      ]),
    },
  ],
  [
    "set_launches_io",
    {
      queues: new Map([
        [
          "set_launch_inputs",
          consume(queues.launches.inputs.set, async () => [
            (await import("./jobs/set-launch-inputs")).setLaunchInputs,
          ]),
        ],
        [
          "set_launch_output",
          consume(queues.launches.outputs.set, async () => [
            (await import("./jobs/set-launch-output")).setLaunchOutput,
          ]),
        ],
        [
          "save_node_artefacts",
          consume(queues.launches.artefacts.save, async () => [
            (await import("./jobs/save-launch-artefacts")).saveLaunchArtefacts,
          ]),
        ],
        [
          "set_launches_errors",
          consume(queues.launches.errors.set, async () => [
            (await import("./jobs/set-launch-errors")).setLaunchErrors,
          ]),
        ],
        [
          "record_launch_interrupted",
          consume(queues.launches.interrupted.record, async () => [
            (await import("./jobs/record-launch-interrupted"))
              .recordLaunchInterrupted,
          ]),
        ],
      ]),
    },
  ],
  [
    "update_packages",
    {
      queues: new Map([
        [
          "check_updates",
          consume(queues.packages.checkUpdates, async () => [
            (await import("./jobs/check-package-updates")).checkPackageUpdates,
          ]),
        ],
        [
          "update_packages",
          consume(queues.packages.update, async () => [
            (await import("./jobs/update-package")).updatePackage,
          ]),
        ],
      ]),
    },
  ],
]);

const logger = createLogger("worker");

await streams.pipeline.messages.connect();
await streams.pipeline.metrics.outputs.connect();
await streams.pipeline.metrics.finished.connect();
await streams.pipeline.errors.connect();
await streams.pipeline.runs.nodes.connect();
await streams.pipeline.runs.launches.connect();
await streams.pipeline.runs.executions.connect();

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

    await redis.disconnect();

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
