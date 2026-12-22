import env from "utils/env";
import "reflect-metadata";

import { createMetricsApp } from "api/metrics/server";
import { createLogger } from "utils/logger";
import { redisCheck } from "packages/health/redis";
import { liveState } from "packages/launches/live-state";
import { createMonitoringMetrics } from "packages/monitoring/metrics";
import {
  inspectedQueues,
  queuedLaunches,
} from "packages/monitoring/queue-inspection";
import { queueMetrics } from "packages/monitoring/queue-metrics";
import { closeServer, onShutdown } from "utils/shutdown";

const logger = createLogger("metrics");
logger.debug("Start metrics");

const metrics = createMonitoringMetrics({
  queues: inspectedQueues(),
  launches: liveState,
  queuedLaunches,
  bullmqMetrics: queueMetrics,
});

const PORT =
  (() => {
    const port = env["METRICS_PORT"];
    if (port) {
      return parseInt(port);
    }
    return 0;
  })() || 80;

const server = createMetricsApp(metrics, { ready: [redisCheck] }).listen(
  PORT,
  () => {
    logger.debug("Server is running");
  }
);
onShutdown(logger, () => closeServer(server));
