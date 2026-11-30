import { Application, Response } from "express";
import { HealthReport, liveness, Probes, readiness } from "packages/health";

function send(res: Response, report: HealthReport) {
  res.set("Cache-Control", "no-store");
  res.status(report.status === "ok" ? 200 : 503).json(report);
}

/**
 * Serves the orchestrator probes: `/livez` (the process works, no
 * dependencies), `/readyz` (it can serve: dependencies reachable, not
 * shutting down) and `/health`, the legacy alias of `/livez`. Apps built on
 * the core-kit server already answer `/health` and pass `alias: false`.
 * Mount before any catch-all route.
 */
export function mountHealth(
  app: Application,
  probes: Probes,
  { alias = true }: { alias?: boolean } = {}
) {
  const live = async (_req: unknown, res: Response) =>
    send(res, await liveness(probes));
  app.get("/livez", live);
  if (alias) {
    app.get("/health", live);
  }
  app.get("/readyz", async (_req, res) => send(res, await readiness(probes)));
}
