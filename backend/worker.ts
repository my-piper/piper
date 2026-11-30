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
let shutting = false;
const GRACEFUL_SHUTDOWN_TIMEOUT = 120;

const shutdown = async () => {
  if (shutting) {
    return;
  }
  shutting = true;
  logger.debug(`Graceful shutdown in ${GRACEFUL_SHUTDOWN_TIMEOUT}s`);
  setTimeout(() => {
    logger.warn("Couldn't close queues, hardcore exiting");
    process.exit(1);
  }, secondsToMilliseconds(GRACEFUL_SHUTDOWN_TIMEOUT));

  await Promise.all(
    (() => {
      const promises = [];
      for (const [id, queue] of processing) {
        logger.info(`Closing queue ${id}`);
        promises.push(queue.queue.close());
      }
      return promises;
    })(),
  );
  logger.info("Queues are closed");

  await redis.disconnect();

  if (health) {
    await new Promise<void>((resolve, reject) => {
      health.close((err) => {
        if (err) {
          reject(err);
        } else {
          logger.info("Health check has stopped");
          resolve();
        }
      });
    });
  }
  logger.info(`Worker stopped! See you on the flip side! 😉😘`);
  process.exit(0);
};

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

process.on("SIGINT", async (signal) => {
  logger.info(`Our process ${process.pid} has been interrupted ${signal}`);
  await shutdown();
});

process.on("SIGTERM", async (signal) => {
  logger.info(`Our process ${process.pid} received a SIGTERM signal ${signal}`);
  await shutdown();
});

logger.info("Worker is running");

if (options.health) {
  const app = express();
  app.get("/health", (req, res) => {
    res.status(200).send("I am alive 😘");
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
