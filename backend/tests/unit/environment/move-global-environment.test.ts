import type { Logger } from "utils/logger";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => {
  const transaction = { set: vi.fn(), del: vi.fn(), exec: vi.fn() };
  transaction.set.mockReturnValue(transaction);
  transaction.del.mockReturnValue(transaction);
  return {
    transaction,
    redis: {
      get: vi.fn(),
      type: vi.fn(),
      set: vi.fn(),
      del: vi.fn(),
      multi: vi.fn(() => transaction),
    },
  };
});

vi.mock("app/redis", () => ({ default: doubles.redis }));
vi.mock("app/redis/redis", () => ({ default: doubles.redis }));

const { moveGlobalEnvironment } = await import(
  "packages/environment/move-global-environment"
);
const { readGlobalEnvironment, writeGlobalEnvironment } = await import(
  "packages/environment/global-environment-store"
);
const { Environment } = await import("models/environment");

const LEGACY = JSON.stringify({ variables: { TOKEN: "legacy" } });
const CURRENT = JSON.stringify({ variables: { TOKEN: "current" } });

function storedAt(values: Record<string, string>, lists: string[] = []) {
  doubles.redis.get.mockImplementation(
    async (key: string) => values[key] ?? null
  );
  doubles.redis.type.mockImplementation(async (key: string) =>
    lists.includes(key) ? "list" : key in values ? "string" : "none"
  );
}

let logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };

beforeEach(() => {
  for (const double of [
    doubles.redis.get,
    doubles.redis.set,
    doubles.redis.del,
  ]) {
    double.mockReset();
  }
  doubles.redis.multi.mockClear();
  doubles.transaction.set.mockClear();
  doubles.transaction.del.mockClear();
  doubles.transaction.exec.mockClear();
  logger = { info: vi.fn(), warn: vi.fn() };
});

describe("reading the Global Environment", () => {
  it("reads its own key first", async () => {
    storedAt({ "global:environment": CURRENT, environment: LEGACY });

    const environment = await readGlobalEnvironment();

    expect(environment.variables.get("TOKEN")).toBe("current");
  });

  it("falls back to the legacy key until it has moved", async () => {
    storedAt({ environment: LEGACY });

    const environment = await readGlobalEnvironment();

    expect(environment.variables.get("TOKEN")).toBe("legacy");
  });

  it("ignores a scope's list at the legacy key", async () => {
    storedAt({}, ["environment"]);

    const environment = await readGlobalEnvironment();

    expect(environment).toBeNull();
    expect(doubles.redis.get).not.toHaveBeenCalledWith("environment");
  });

  it("is null when neither key is set", async () => {
    storedAt({});

    const environment = await readGlobalEnvironment();

    expect(environment).toBeNull();
  });
});

describe("writing the Global Environment", () => {
  it("writes its own key and drops the legacy one", async () => {
    storedAt({ environment: LEGACY });
    const environment = new Environment({
      variables: new Map([["TOKEN", "t"]]),
    });

    await writeGlobalEnvironment(environment);

    expect(doubles.redis.set).toHaveBeenCalledExactlyOnceWith(
      "global:environment",
      expect.any(String)
    );
    expect(doubles.redis.del).toHaveBeenCalledExactlyOnceWith("environment");
  });

  it("leaves a scope's list at the legacy key alone", async () => {
    storedAt({}, ["environment"]);

    await writeGlobalEnvironment(new Environment({ variables: new Map() }));

    expect(doubles.redis.del).not.toHaveBeenCalled();
  });
});

describe("moving the Global Environment", () => {
  it("copies the legacy key to its own and deletes the legacy key in one MULTI", async () => {
    storedAt({ environment: LEGACY });

    await moveGlobalEnvironment(false, logger as unknown as Logger);

    expect(doubles.transaction.set).toHaveBeenCalledExactlyOnceWith(
      "global:environment",
      LEGACY
    );
    expect(doubles.transaction.del).toHaveBeenCalledExactlyOnceWith(
      "environment"
    );
    expect(doubles.transaction.exec).toHaveBeenCalledOnce();
  });

  it("only reports with a dry run", async () => {
    storedAt({ environment: LEGACY });

    await moveGlobalEnvironment(true, logger as unknown as Logger);

    expect(logger.info).toHaveBeenCalledWith(
      'Move "environment" to "global:environment"'
    );
    expect(doubles.redis.multi).not.toHaveBeenCalled();
  });

  it("does nothing when nothing is left at the legacy key", async () => {
    storedAt({ "global:environment": CURRENT });

    await moveGlobalEnvironment(false, logger as unknown as Logger);

    expect(doubles.redis.multi).not.toHaveBeenCalled();
  });

  it("does not move a scope's list at the legacy key", async () => {
    storedAt({}, ["environment"]);

    await moveGlobalEnvironment(false, logger as unknown as Logger);

    expect(doubles.redis.multi).not.toHaveBeenCalled();
  });

  it("touches neither key when both are set", async () => {
    storedAt({ "global:environment": CURRENT, environment: LEGACY });

    await moveGlobalEnvironment(false, logger as unknown as Logger);

    expect(logger.warn).toHaveBeenCalledOnce();
    expect(doubles.redis.multi).not.toHaveBeenCalled();
  });
});
