import "../../helpers/registry";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as YAML from "yaml";

const doubles = vi.hoisted(() => ({
  nodePackages: { findOne: vi.fn() },
  redis: { rPush: vi.fn(), expire: vi.fn() },
  get: vi.fn(),
}));

vi.mock("app/mongo", () => ({
  default: { nodePackages: doubles.nodePackages },
}));
vi.mock("core-kit/packages/redis", () => ({ default: doubles.redis }));
vi.mock("core-kit/packages/redis/redis", () => ({ default: doubles.redis }));
vi.mock("core-kit/packages/io", () => ({ notify: vi.fn() }));
vi.mock("axios", () => ({ default: { get: doubles.get } }));

const { checkUpdates } = await import(
  "packages/node-packages/check-package-updates"
);

const URL = "https://example.com/echo_package.yaml";

function remote(changes: object) {
  return YAML.stringify({
    _id: "echo_package",
    version: 3,
    title: "Echo package",
    description: "Echo nodes",
    nodes: {
      echo_node: { _id: "echo_node", title: "Echo", execution: "rapid" },
    },
    ...changes,
  });
}

function reported() {
  const [[, json]] = doubles.redis.rPush.mock.calls;
  return JSON.parse(json);
}

beforeEach(() => {
  for (const mock of [
    doubles.nodePackages.findOne,
    doubles.redis.rPush,
    doubles.redis.expire,
    doubles.get,
  ]) {
    mock.mockReset();
  }
  doubles.nodePackages.findOne.mockResolvedValue({
    _id: "echo_package",
    version: 2,
    url: URL,
  });
});

describe("checking a package for updates", () => {
  it("reports a newer version at the package's URL", async () => {
    doubles.get.mockResolvedValue({ data: remote({}) });

    await checkUpdates("echo_package");

    expect(reported()).toMatchObject({
      current: { _id: "echo_package", version: 2 },
      updated: { _id: "echo_package", version: 3 },
    });
    expect(reported()).not.toHaveProperty("errors");
  });

  it.each([
    {
      changes: { _id: "Echo!" },
      errors:
        'Node package schema invalid: /_id: must match pattern "^[a-z0-9_]{3,40}$"',
    },
    { changes: { nodes: {} }, errors: "Package has no nodes" },
    {
      changes: {
        nodes: { script: { _id: "script", title: "Script" } },
      },
      errors: "Node id script is reserved",
    },
  ])(
    "reports what the publish gate refuses: $errors",
    async ({ changes, errors }) => {
      doubles.get.mockResolvedValue({ data: remote(changes) });

      await checkUpdates("echo_package");

      expect(reported()).toMatchObject({ errors });
      expect(reported()).not.toHaveProperty("updated");
    }
  );
});
