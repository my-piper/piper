import net from "node:net";
import { secondsToMilliseconds } from "date-fns";
import { Job } from "bullmq";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { allowTestServer } from "./network";

// shorter than the real 30 s to keep the suite fast, and still longer than
// the 5 s an idle worker's blocking read lasts
const SOCKET_TIMEOUT = secondsToMilliseconds(7);

/**
 * A TCP proxy in front of the run's Redis that can go silent: its open
 * connections stay open but carry nothing, as when the network drops them
 * without telling either end. New connections work.
 */
function createSilentProxy(redisPort: number) {
  const sockets = new Set<net.Socket>();
  let accepted = 0;
  const server = net.createServer((client) => {
    accepted += 1;
    const upstream = net.connect({ host: "127.0.0.1", port: redisPort });
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => socket.destroy());
    }
    client.pipe(upstream).pipe(client);
  });

  return {
    accepted: () => accepted,
    start: () =>
      new Promise<number>((resolve) =>
        server.listen(0, "127.0.0.1", () =>
          resolve((server.address() as net.AddressInfo).port)
        )
      ),
    silence: () =>
      sockets.forEach((socket) => {
        socket.unpipe();
        socket.resume();
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        sockets.forEach((socket) => socket.destroy());
      }),
  };
}

class Ping {
  constructor(defs?: Partial<Ping>) {
    Object.assign(this, defs);
  }
}

describe("BullMQ's Redis connection", () => {
  const redisPort = Number(process.env.BULL_REDIS_PORT);
  const proxy = createSilentProxy(redisPort);
  let redis: typeof import("app/queue/redis").default;
  let JobsQueue: typeof import("app/queue").JobsQueue;

  beforeAll(async () => {
    const port = await proxy.start();
    allowTestServer(port);
    // the stubbed BULL_REDIS_PORT replaces it in the allowed ports
    allowTestServer(redisPort);
    vi.stubEnv("BULL_REDIS_PORT", String(port));
    vi.resetModules();
    vi.doMock("app/queue/consts", async (original) => ({
      ...(await original<typeof import("app/queue/consts")>()),
      BULL_REDIS_SOCKET_TIMEOUT: SOCKET_TIMEOUT,
    }));
    ({ default: redis } = await import("app/queue/redis"));
    ({ JobsQueue } = await import("app/queue"));
  });

  afterAll(async () => {
    redis.disconnect();
    await proxy.stop();
    vi.doUnmock("app/queue/consts");
    vi.unstubAllEnvs();
  });

  it("stays open while a worker waits for jobs, and is replaced once it goes silent", async () => {
    const handler = vi.fn(async (_payload: Ping, _job?: Job) => undefined);
    const queue = new JobsQueue("queue_connection_test", Ping);
    queue.process(handler);
    await queue.plan();
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1), {
      timeout: 5000,
    });

    // two blocking reads of 5 s, together longer than the socket timeout
    const connections = proxy.accepted();
    await new Promise((resolve) => setTimeout(resolve, 11_000));
    const connectionsAfterIdle = proxy.accepted();
    proxy.silence();
    const planned = queue.plan();
    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(2), {
      timeout: 2 * SOCKET_TIMEOUT,
      interval: 100,
    });
    await planned;
    await queue.close();

    expect(connectionsAfterIdle).toBe(connections);
    expect(proxy.accepted()).toBeGreaterThan(connections);
  }, 45_000);
});
