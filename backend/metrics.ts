import env from "core-kit/env";
import "reflect-metadata";

import { createLogger } from "core-kit/packages/logger";
import express from "express";
import { queueMetrics } from "packages/monitoring/queue-metrics";

const logger = createLogger("metrics");
logger.debug("Start metrics");

const app = express();

app.get("/metrics", async (req, res) => {
  try {
    const metrics = await queueMetrics();
    const metricsData = metrics.join("\n");
    res.set("Content-Type", "text/plain");
    res.send(metricsData);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

const PORT =
  (() => {
    const port = env["METRICS_PORT"];
    if (port) {
      return parseInt(port);
    }
    return 0;
  })() || 80;

app.listen(PORT, () => {
  logger.debug("Server is running");
});
