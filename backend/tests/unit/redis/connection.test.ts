import { EventEmitter } from "events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { sentry } = vi.hoisted(() => ({
  sentry: { captureException: vi.fn() },
}));
vi.mock("app/sentry", () => ({ default: sentry }));

import { watchConnection } from "app/redis/connection";

function createLogger() {
  return { error: vi.fn(), debug: vi.fn(), info: vi.fn() };
}

function refused() {
  return Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:6379"), {
    code: "ECONNREFUSED",
  });
}

beforeEach(() => {
  sentry.captureException.mockClear();
});

describe("watchConnection", () => {
  it("keeps the process running when Redis refuses the connection", () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    const client = new EventEmitter();
    watchConnection(client, createLogger() as never);

    client.emit("error", refused());

    expect(kill).not.toHaveBeenCalled();
    kill.mockRestore();
  });

  it("reports an outage once, however many retries fail", () => {
    const client = new EventEmitter();
    const logger = createLogger();
    watchConnection(client, logger as never);

    client.emit("error", refused());
    client.emit("error", refused());
    client.emit("error", refused());

    expect(sentry.captureException).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledOnce();
    expect(logger.debug).toHaveBeenCalledTimes(2);
  });

  it("reports the next outage again once the client was ready", () => {
    const client = new EventEmitter();
    const logger = createLogger();
    watchConnection(client, logger as never);

    client.emit("error", refused());
    client.emit("ready");
    client.emit("error", refused());

    expect(logger.info).toHaveBeenCalledWith("Reconnected");
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it("logs nothing when the first connection becomes ready", () => {
    const client = new EventEmitter();
    const logger = createLogger();
    watchConnection(client, logger as never);

    client.emit("ready");

    expect(logger.info).not.toHaveBeenCalled();
  });
});
