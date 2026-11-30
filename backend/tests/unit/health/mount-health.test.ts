import express from "express";
import { createServer, Server } from "node:http";
import type { Check } from "packages/health";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allowHttpTestServer } from "../../helpers/network";

let server: Server;
let agent: ReturnType<typeof request.agent>;
let markShuttingDown: () => void;

const ok: Check = { name: "queues", run: () => Promise.resolve() };
const down: Check = {
  name: "mongo",
  run: () => Promise.reject(new Error("connection refused")),
};

async function serve(
  probes: { live?: Check[]; ready?: Check[] },
  alias = true
) {
  // the shutdown flag is module state
  vi.resetModules();
  const { mountHealth } = await import("api/health");
  ({ markShuttingDown } = await import("packages/health"));
  const app = express();
  mountHealth(app, probes, { alias });
  server = createServer(app);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve())
  );
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Health test server has no TCP address");
  allowHttpTestServer(address.port);
  agent = request.agent(`http://127.0.0.1:${address.port}`).timeout(2000);
}

beforeEach(() => {
  server = undefined;
});

afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe("mountHealth", () => {
  it("answers liveness 200 while a dependency is down", async () => {
    await serve({ live: [ok], ready: [down] });

    const response = await agent.get("/livez");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok", checks: { queues: "ok" } });
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("answers readiness 503 while a dependency is down", async () => {
    await serve({ live: [ok], ready: [down] });

    const response = await agent.get("/readyz");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      status: "fail",
      checks: { shutdown: "ok", queues: "ok", mongo: "fail" },
    });
    expect(response.text).not.toContain("refused");
  });

  it("answers readiness 503 once shutting down", async () => {
    await serve({ live: [ok] });

    markShuttingDown();
    const ready = await agent.get("/readyz");
    const live = await agent.get("/livez");

    expect(ready.status).toBe(503);
    expect(live.status).toBe(200);
  });

  it.each([
    { alias: true, status: 200 },
    { alias: false, status: 404 },
  ])("answers /health $status with alias $alias", async ({ alias, status }) => {
    await serve({ live: [ok] }, alias);

    const response = await agent.get("/health");

    expect(response.status).toBe(status);
  });
});
