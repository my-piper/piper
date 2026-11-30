import env from "core-kit/env";
import "reflect-metadata";

import { createMetricsApp } from "api/metrics/server";
import { createLogger } from "core-kit/packages/logger";
import { liveState } from "packages/launches/live-state";
import { createMonitoringMetrics } from "packages/monitoring/metrics";
import { inspectedQueues } from "packages/monitoring/queue-inspection";
import { queueMetrics } from "packages/monitoring/queue-metrics";

const logger = createLogger("metrics");
logger.debug("Start metrics");

const metrics = createMonitoringMetrics({
  queues: inspectedQueues(),
  launches: liveState,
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

createMetricsApp(metrics).listen(PORT, () => {
  logger.debug("Server is running");
});
