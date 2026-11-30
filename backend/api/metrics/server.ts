import { createLogger } from "core-kit/packages/logger";
import express, { Request, Response } from "express";
import { MonitoringMetrics } from "packages/monitoring/metrics";

const logger = createLogger("metrics");

// Serves `/metrics` to the internal Prometheus scrape.
export function createMetricsApp(metrics: MonitoringMetrics) {
  const app = express();
  app.disable("x-powered-by");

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
