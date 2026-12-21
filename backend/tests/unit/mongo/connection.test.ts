import { beforeEach, describe, expect, it, vi } from "vitest";

const { sentry } = vi.hoisted(() => ({
  sentry: { captureException: vi.fn(), flush: vi.fn() },
}));
vi.mock("app/sentry", () => ({ default: sentry }));

import { connectOrExit } from "app/mongo/connection";

function createLogger() {
  return { error: vi.fn() };
}

function closed() {
  return new Error("connection <monitor> to 10.0.2.21:27017 closed");
}

beforeEach(() => {
  sentry.captureException.mockReset();
  sentry.flush.mockReset().mockResolvedValue(true);
});

describe("connectOrExit", () => {
  it("exits with code 1 when the first connect fails", async () => {
    const error = closed();
    const client = { connect: vi.fn().mockRejectedValue(error) };
    const logger = createLogger();
    const exit = vi.fn();

    await connectOrExit(client, logger as never, exit);

    expect(logger.error).toHaveBeenCalledOnce();
    expect(sentry.captureException).toHaveBeenCalledWith(error);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("sends the error to Sentry before it exits", async () => {
    const order: string[] = [];
    sentry.flush.mockImplementation(async () => {
      order.push("flush");
      return true;
    });
    const client = { connect: vi.fn().mockRejectedValue(closed()) };
    const exit = vi.fn(() => order.push("exit"));

    await connectOrExit(client, createLogger() as never, exit);

    expect(order).toEqual(["flush", "exit"]);
  });

  it("keeps the process running when the first connect succeeds", async () => {
    const client = { connect: vi.fn().mockResolvedValue(undefined) };
    const exit = vi.fn();

    await connectOrExit(client, createLogger() as never, exit);

    expect(exit).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});
