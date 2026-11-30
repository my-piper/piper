import { REGISTRY_TOKEN } from "consts/registry";
import { createLogger } from "core-kit/packages/logger";
import { mountHealth } from "api/health";
import express, { Request, Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { posix } from "node:path";
import { Probes } from "packages/health";
import { contentType } from "packages/registry/content-type";
import { getFile } from "packages/registry/files";
import { createRegistryMetrics, fileSource } from "packages/registry/metrics";

const logger = createLogger("registry");

const FILE = /^\/([a-z0-9_]+)\/(\d+)\/(.+)$/;

function authorized(header: string | undefined): boolean {
  if (!REGISTRY_TOKEN) {
    return true;
  }

  if (!header) {
    return false;
  }
  const expected = Buffer.from(`Bearer ${REGISTRY_TOKEN}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// The file path inside a package version, or null when it would leave it.
function filePath(encoded: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  const normalized = posix.normalize(path);
  if (normalized !== path || normalized.startsWith("../")) {
    return null;
  }
  return path;
}

// Serves Package Registry files to Deno. A published version never changes,
// so files may be cached forever. `/metrics` is for the internal Prometheus
// scrape and needs no token: like the files, it is reachable only from the
// internal networks, like the health probes.
export function createRegistryApp(probes: Probes = {}) {
  const app = express();
  app.disable("x-powered-by");
  mountHealth(app, probes);
  const metrics = createRegistryMetrics();

  app.get("/metrics", async (_req: Request, res: Response) => {
    res.set("Content-Type", metrics.contentType);
    res.send(await metrics.render());
  });

  app.get(FILE, async (req: Request, res: Response) => {
    const started = process.hrtime.bigint();
    const source = fileSource(FILE.exec(req.path)[1]);
    res.on("finish", () => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      metrics.observe(res.statusCode, source, seconds);
    });

    if (!authorized(req.headers.authorization)) {
      res.sendStatus(401);
      return;
    }

    const [, nodePackage, version, encoded] = FILE.exec(req.path);
    const path = filePath(encoded);
    if (!path) {
      res.sendStatus(404);
      return;
    }

    try {
      const data = await getFile(nodePackage, parseInt(version), path);
      if (!data) {
        res.sendStatus(404);
        return;
      }
      res.set("Content-Type", contentType(path));
      res.set("Cache-Control", "public, max-age=31536000, immutable");
      res.send(data);
    } catch (e) {
      logger.error(e);
      res.sendStatus(502);
    }
  });

  app.use((_req: Request, res: Response) => {
    res.sendStatus(404);
  });

  return app;
}
