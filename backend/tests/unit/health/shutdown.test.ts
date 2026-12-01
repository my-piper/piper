import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (signal: NodeJS.Signals) => Promise<void>;

let handlers: Map<string, Handler>;
let exit: ReturnType<typeof vi.fn>;
let health: typeof import("packages/health");
let onShutdown: typeof import("utils/shutdown").onShutdown;
let closeOnShutdown: typeof import("utils/shutdown").closeOnShutdown;

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never;

beforeEach(async () => {
  // the shutdown flag is module state
  vi.resetModules();
  handlers = new Map();
  vi.spyOn(process, "on").mockImplementation(((
    event: string,
    handler: Handler
  ) => {
    handlers.set(event, handler);
    return process;
  }) as never);
  exit = vi.fn();
  vi.spyOn(process, "exit").mockImplementation(exit as never);
  health = await import("packages/health");
  ({ onShutdown, closeOnShutdown } = await import("utils/shutdown"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("onShutdown", () => {
  it("answers not ready, stops and exits 0 on SIGTERM", async () => {
    let readyWhileStopping: string;
    const stop = vi.fn(async () => {
      readyWhileStopping = (await health.readiness({})).status;
    });
    onShutdown(logger, stop);

    await handlers.get("SIGTERM")("SIGTERM");

    expect(readyWhileStopping).toBe("fail");
    expect(stop).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("stops once when SIGINT follows SIGTERM", async () => {
    const stop = vi.fn(async () => undefined);
    onShutdown(logger, stop);

    await handlers.get("SIGTERM")("SIGTERM");
    await handlers.get("SIGINT")("SIGINT");

    expect(stop).toHaveBeenCalledOnce();
  });

  it("exits 1 when stopping fails", async () => {
    const stop = vi.fn(async () => {
      throw new Error("close failed");
    });
    onShutdown(logger, stop);

    await handlers.get("SIGTERM")("SIGTERM");

    expect(exit).toHaveBeenCalledWith(1);
    expect(exit).not.toHaveBeenCalledWith(0);
  });

  it("exits 1 when stopping outlives the timeout", async () => {
    vi.useFakeTimers();
    const stop = () => new Promise<void>(() => undefined);
    onShutdown(logger, stop, 30_000);

    void handlers.get("SIGTERM")("SIGTERM");
    await vi.advanceTimersByTimeAsync(30_000);

    expect(exit).toHaveBeenCalledWith(1);
  });

  it("closes the registered clients after stopping", async () => {
    const order: string[] = [];
    closeOnShutdown("redis", async () => {
      order.push("redis");
    });
    closeOnShutdown("bull_redis", async () => {
      order.push("bull_redis");
    });
    onShutdown(logger, async () => {
      order.push("stop");
    });

    await handlers.get("SIGTERM")("SIGTERM");

    expect(order).toEqual(["stop", "redis", "bull_redis"]);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it("closes the other clients and exits 1 when one fails to close", async () => {
    const closed = vi.fn(async () => undefined);
    closeOnShutdown("redis", async () => {
      throw new Error("quit failed");
    });
    closeOnShutdown("bull_redis", closed);
    onShutdown(logger, async () => undefined);

    await handlers.get("SIGTERM")("SIGTERM");

    expect(closed).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledWith(1);
  });
});
