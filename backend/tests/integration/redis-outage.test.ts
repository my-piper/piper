import net from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { allowTestServer } from "./network";

/**
 * A TCP proxy in front of the run's Redis, so the suite can take Redis away
 * from one client without stopping the Redis the other suites share.
 */
function createRedisProxy(redisPort: number) {
  const sockets = new Set<net.Socket>();
  let server: net.Server;

  const start = (port = 0) =>
    new Promise<number>((resolve) => {
      server = net.createServer((client) => {
        const upstream = net.connect({ host: "127.0.0.1", port: redisPort });
        for (const socket of [client, upstream]) {
          sockets.add(socket);
          socket.on("close", () => sockets.delete(socket));
          socket.on("error", () => socket.destroy());
        }
        client.pipe(upstream).pipe(client);
      });
      server.listen(port, "127.0.0.1", () =>
        resolve((server.address() as net.AddressInfo).port)
      );
    });

  const stop = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      sockets.forEach((socket) => socket.destroy());
    });

  return { start, stop };
}

describe("a Redis outage", () => {
  const proxy = createRedisProxy(Number(process.env.BULL_REDIS_PORT));
  let port: number;
  let redis: typeof import("app/redis/redis").default;
  let readiness: typeof import("packages/health").readiness;
  let redisCheck: typeof import("packages/health/redis").redisCheck;

  beforeAll(async () => {
    port = await proxy.start();
    allowTestServer(port);
    vi.stubEnv("REDIS_URL", `redis://127.0.0.1:${port}/1`);
    vi.resetModules();
    ({ default: redis } = await import("app/redis/redis"));
    ({ readiness } = await import("packages/health"));
    ({ redisCheck } = await import("packages/health/redis"));
  });

  afterAll(async () => {
    await redis.quit();
    await proxy.stop();
    vi.unstubAllEnvs();
  });

  it("fails readiness without killing the process, and recovers when Redis is back", async () => {
    // here, not in beforeAll: restoreMocks undoes spies before each test
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    const probes = { ready: [redisCheck] };
    const before = await readiness(probes);

    await proxy.stop();
    await vi.waitFor(() => expect(redis.isReady).toBe(false));
    const during = await readiness(probes);
    await proxy.start(port);
    await vi.waitFor(() => expect(redis.isReady).toBe(true), {
      timeout: 5000,
    });
    const after = await readiness(probes);
    await redis.set("redis-outage-test", "back");

    expect(before.status).toBe("ok");
    expect(during).toMatchObject({ status: "fail", checks: { redis: "fail" } });
    expect(after.status).toBe("ok");
    expect(await redis.get("redis-outage-test")).toBe("back");
    expect(kill).not.toHaveBeenCalled();
  });
});
