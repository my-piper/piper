import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  redis: { get: vi.fn(), set: vi.fn(), del: vi.fn() },
}));

vi.mock("app/redis", () => ({ default: doubles.redis }));
vi.mock("app/redis/redis", () => ({ default: doubles.redis }));

const { readGlobalEnvironment, writeGlobalEnvironment } = await import(
  "packages/environment/global-environment-store"
);
const { Environment } = await import("models/environment");

function storedAt(values: Record<string, string>) {
  doubles.redis.get.mockImplementation(
    async (key: string) => values[key] ?? null
  );
}

beforeEach(() => {
  for (const double of Object.values(doubles.redis)) {
    double.mockReset();
  }
});

describe("reading the Global Environment", () => {
  it("reads its own key", async () => {
    storedAt({
      "global:environment": JSON.stringify({ variables: { TOKEN: "current" } }),
    });

    const environment = await readGlobalEnvironment();

    expect(environment.variables.get("TOKEN")).toBe("current");
  });

  it("is null when none was set", async () => {
    storedAt({});

    const environment = await readGlobalEnvironment();

    expect(environment).toBeNull();
  });
});

describe("writing the Global Environment", () => {
  it("writes only its own key", async () => {
    const environment = new Environment({
      variables: new Map([["TOKEN", "t"]]),
    });

    await writeGlobalEnvironment(environment);

    expect(doubles.redis.set).toHaveBeenCalledExactlyOnceWith(
      "global:environment",
      expect.any(String)
    );
    const [, json] = doubles.redis.set.mock.calls[0];
    expect(JSON.parse(json)).toEqual({ variables: { TOKEN: "t" } });
    expect(doubles.redis.del).not.toHaveBeenCalled();
  });
});
