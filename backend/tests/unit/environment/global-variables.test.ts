import { DataError, NotFoundError } from "types/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  redis: { get: vi.fn(), type: vi.fn(), set: vi.fn(), del: vi.fn() },
}));

vi.mock("app/redis", () => ({ default: doubles.redis }));
vi.mock("app/redis/redis", () => ({ default: doubles.redis }));

const { renameGlobalVariable } = await import(
  "packages/environment/rename-global-variable"
);
const { removeGlobalVariable } = await import(
  "packages/environment/remove-global-variable"
);

function stored(variables: object, visible: string[] = []) {
  return JSON.stringify({ variables, visible });
}

function written() {
  const [[key, json]] = doubles.redis.set.mock.calls;
  return { key, environment: JSON.parse(json) };
}

beforeEach(() => {
  doubles.redis.get.mockReset();
  doubles.redis.set.mockReset();
  doubles.redis.del.mockReset();
  doubles.redis.type.mockReset();
});

describe("renaming a Global Variable", () => {
  it("moves the value and the visibility to the new name", async () => {
    doubles.redis.get.mockResolvedValue(stored({ OLD: "a" }, ["OLD"]));

    await renameGlobalVariable("OLD", "NEW");

    expect(written()).toMatchObject({
      key: "global:environment",
      environment: { variables: { NEW: "a" }, visible: ["NEW"] },
    });
    expect(written().environment.variables).not.toHaveProperty("OLD");
  });

  it.each([
    { name: "no Global Environment", json: null },
    { name: "no such Variable", json: stored({ OTHER: "o" }) },
  ])("answers not found for $name", async ({ json }) => {
    doubles.redis.get.mockResolvedValue(json);

    const renaming = renameGlobalVariable("OLD", "NEW");

    await expect(renaming).rejects.toBeInstanceOf(NotFoundError);
    expect(doubles.redis.set).not.toHaveBeenCalled();
  });

  it("refuses a name that is taken", async () => {
    doubles.redis.get.mockResolvedValue(stored({ OLD: "a", NEW: "b" }));

    const renaming = renameGlobalVariable("OLD", "NEW");

    await expect(renaming).rejects.toBeInstanceOf(DataError);
    await expect(renaming).rejects.toThrow("Variable NEW already exists");
    expect(doubles.redis.set).not.toHaveBeenCalled();
  });
});

describe("removing a Global Variable", () => {
  it("drops the value and the visibility", async () => {
    doubles.redis.get.mockResolvedValue(
      stored({ GONE: "a", KEPT: "b" }, ["GONE", "KEPT"])
    );

    await removeGlobalVariable("GONE");

    expect(written().environment).toMatchObject({
      variables: { KEPT: "b" },
      visible: ["KEPT"],
    });
    expect(written().environment.variables).not.toHaveProperty("GONE");
  });

  it("does nothing without a Global Environment", async () => {
    doubles.redis.get.mockResolvedValue(null);

    await removeGlobalVariable("GONE");

    expect(doubles.redis.set).not.toHaveBeenCalled();
  });
});
