import { afterEach, describe, expect, it, vi } from "vitest";

async function load() {
  vi.resetModules();
  return import("core-kit/packages/queue/consts");
}

afterEach(() => {
  vi.resetModules();
});

describe("queue connection settings", () => {
  it("falls back to the defaults", async () => {
    vi.stubEnv("BULL_REDIS_HOST", "");
    vi.stubEnv("BULL_REDIS_PORT", "");
    vi.stubEnv("BULL_REDIS_DB", "");

    const consts = await load();

    expect(consts.BULL_REDIS_HOST).toBe("redis");
    expect(consts.BULL_REDIS_PORT).toBe(6379);
    expect(consts.BULL_REDIS_DB).toBe(5);
  });

  it("reads the settings from the environment", async () => {
    vi.stubEnv("BULL_REDIS_HOST", "queue-redis");
    vi.stubEnv("BULL_REDIS_PORT", "6380");
    vi.stubEnv("BULL_REDIS_DB", "2");

    const consts = await load();

    expect(consts.BULL_REDIS_HOST).toBe("queue-redis");
    expect(consts.BULL_REDIS_PORT).toBe(6380);
    expect(consts.BULL_REDIS_DB).toBe(2);
  });

  it.each([
    { db: "0", expected: 5 },
    { db: "abc", expected: 5 },
    { db: "7", expected: 7 },
  ])("reads the database $db as $expected", async ({ db, expected }) => {
    vi.stubEnv("BULL_REDIS_DB", db);

    const consts = await load();

    expect(consts.BULL_REDIS_DB).toBe(expected);
  });

  it.each([
    { port: "0", expected: 6379 },
    { port: "abc", expected: 6379 },
  ])("reads the port $port as $expected", async ({ port, expected }) => {
    vi.stubEnv("BULL_REDIS_PORT", port);

    const consts = await load();

    expect(consts.BULL_REDIS_PORT).toBe(expected);
  });
});
