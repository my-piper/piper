import { createLogger } from "core-kit/packages/logger";
import { mountHealth } from "api/health";
import express, { Request, Response } from "express";
import { Probes } from "packages/health";
import { MonitoringMetrics } from "packages/monitoring/metrics";

const logger = createLogger("metrics");

// Serves `/metrics` to the internal Prometheus scrape, and the health probes.
export function createMetricsApp(
  metrics: MonitoringMetrics,
  probes: Probes = {}
) {
  const app = express();
  app.disable("x-powered-by");
  mountHealth(app, probes);

  app.get("/metrics", async (_req: Request, res: Response) => {
    try {
      const body = await metrics.render();
      res.set("Content-Type", metrics.contentType);
      res.send(body);
    } catch (err) {
      logger.error(err);
      res.status(500).send(err.message);
    }
  });

  return app;
}
