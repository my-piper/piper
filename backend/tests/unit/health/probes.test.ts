import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Health = typeof import("packages/health");
let health: Health;

function check(name: string, run: () => Promise<unknown>) {
  return { name, run };
}

const ok = () => Promise.resolve();
const fails = () => Promise.reject(new Error("mongo://user:secret@db down"));
const hangs = () => new Promise<never>(() => undefined);

beforeEach(async () => {
  // the shutdown flag is module state
  vi.resetModules();
  health = await import("packages/health");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("runChecks", () => {
  it("answers ok when every check passes", async () => {
    const checks = [check("mongo", ok), check("redis", ok)];

    const report = await health.runChecks(checks);

    expect(report).toEqual({
      status: "ok",
      checks: { mongo: "ok", redis: "ok" },
    });
  });

  it("fails as a whole when one check fails, without saying why", async () => {
    const checks = [check("mongo", fails), check("redis", ok)];

    const report = await health.runChecks(checks);

    expect(report).toEqual({
      status: "fail",
      checks: { mongo: "fail", redis: "ok" },
    });
    expect(JSON.stringify(report)).not.toContain("secret");
  });

  it("counts a check that throws synchronously as failed", async () => {
    const checks = [
      check("browser", () => {
        throw new Error("no browser");
      }),
    ];

    const report = await health.runChecks(checks);

    expect(report.checks).toEqual({ browser: "fail" });
  });

  it("fails a check that outlives the timeout", async () => {
    vi.useFakeTimers();
    const checks = [check("s3", hangs), check("redis", ok)];

    const pending = health.runChecks(checks, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    const report = await pending;

    expect(report).toEqual({
      status: "fail",
      checks: { s3: "fail", redis: "ok" },
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("runs the checks in parallel", async () => {
    vi.useFakeTimers();
    const slow = () => new Promise((resolve) => setTimeout(resolve, 600));
    const checks = [check("mongo", slow), check("redis", slow)];

    const pending = health.runChecks(checks, 1000);
    await vi.advanceTimersByTimeAsync(600);
    const report = await pending;

    expect(report.status).toBe("ok");
  });

  it("answers ok with no checks", async () => {
    const report = await health.runChecks([]);

    expect(report).toEqual({ status: "ok", checks: {} });
  });
});

describe("probes", () => {
  it("checks only the live checks for liveness", async () => {
    const probes = {
      live: [check("queues", ok)],
      ready: [check("mongo", fails)],
    };

    const report = await health.liveness(probes);

    expect(report).toEqual({ status: "ok", checks: { queues: "ok" } });
  });

  it("checks shutdown, live and ready checks for readiness", async () => {
    const probes = {
      live: [check("queues", ok)],
      ready: [check("mongo", fails)],
    };

    const report = await health.readiness(probes);

    expect(report).toEqual({
      status: "fail",
      checks: { shutdown: "ok", queues: "ok", mongo: "fail" },
    });
  });

  it("is not ready but still alive once shutting down", async () => {
    const probes = { live: [check("queues", ok)], ready: [check("mongo", ok)] };

    health.markShuttingDown();
    const ready = await health.readiness(probes);
    const live = await health.liveness(probes);

    expect(ready.status).toBe("fail");
    expect(ready.checks.shutdown).toBe("fail");
    expect(live.status).toBe("ok");
  });
});
