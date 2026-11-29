import { registry } from "../../helpers/registry";
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as YAML from "yaml";

const catalog = vi.hoisted(() => ({
  nodePackages: { findOne: vi.fn(), updateOne: vi.fn() },
  nodes: { find: vi.fn(), bulkWrite: vi.fn() },
  notify: vi.fn(),
  axios: vi.fn(),
}));

vi.mock("app/mongo", () => ({
  default: { nodePackages: catalog.nodePackages, nodes: catalog.nodes },
}));
vi.mock("core-kit/packages/io", () => ({ notify: catalog.notify }));
vi.mock("axios", () => ({ default: catalog.axios }));
vi.mock("ulid", () => ({ ulid: () => "fixed-cursor" }));

const { publish } = await import("packages/node-packages/catalog");
const { toInstance } = await import("core-kit/packages/transform");
const { NodePackage } = await import("models/node-package");
type PackageSource = Parameters<typeof publish>[0];

const URL = "https://example.com/echo_package.yaml";

type Spec = { _id: string; version: number; node: string };

function described({ _id, version }: Spec) {
  return {
    _id,
    version,
    title: "Echo package",
    description: "Echo nodes",
  };
}

function plainPackage(spec: Spec) {
  return {
    ...described(spec),
    nodes: {
      [spec.node]: {
        _id: spec.node,
        version: 1,
        title: "Echo",
        execution: "rapid",
        script: "export async function run() { return {}; }",
      },
    },
  };
}

function zip(spec: Spec) {
  const files: Record<string, string> = {
    "package.yaml": YAML.stringify(described(spec)),
    [`${spec.node}/schema.yaml`]: YAML.stringify({
      title: "Echo",
      execution: "rapid",
    }),
    [`${spec.node}/script.js`]: "export async function run() { return {}; }",
  };
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([path, text]) => [path, strToU8(text)])
      )
    )
  );
}

type Row = {
  kind: PackageSource["kind"];
  source: (spec: Spec) => PackageSource;
  // registry files a valid publish of `echo_package@3` writes
  files: string[];
  // whether the source brings Nodes (the editor only describes a package)
  writesNodes: boolean;
};

const SOURCES: Row[] = [
  {
    kind: "archive",
    source: (spec) => ({ kind: "archive", data: zip(spec) }),
    files: [
      "echo_package/3/echo_node/schema.yaml",
      "echo_package/3/echo_node/script.js",
      "echo_package/3/package.yaml",
    ],
    writesNodes: true,
  },
  {
    kind: "yaml",
    source: (spec) => ({
      kind: "yaml",
      yaml: YAML.stringify(plainPackage(spec)),
    }),
    files: [],
    writesNodes: true,
  },
  {
    kind: "url",
    source: (spec) => {
      catalog.axios.mockResolvedValue({
        data: YAML.stringify(plainPackage(spec)),
      });
      return { kind: "url", url: URL };
    },
    files: [],
    writesNodes: true,
  },
  {
    kind: "update",
    source: (spec) => ({
      kind: "update",
      nodePackage: toInstance(plainPackage(spec), NodePackage),
    }),
    files: [],
    writesNodes: true,
  },
  {
    kind: "edit",
    source: (spec) => ({
      kind: "edit",
      _id: spec._id,
      nodePackage: toInstance(plainPackage(spec), NodePackage),
    }),
    files: [],
    writesNodes: false,
  },
];

const ADD: Row = {
  kind: "add",
  source: (spec) => ({
    kind: "add",
    nodePackage: toInstance(described(spec), NodePackage),
  }),
  files: [],
  writesNodes: false,
};

const NODE_SOURCES = SOURCES.filter((row) => row.writesNodes);

function installed(version: number | null) {
  catalog.nodePackages.findOne.mockResolvedValue(
    version === null ? null : { _id: "echo_package", version }
  );
}

function existingNodes(nodes: Array<{ _id: string; package: string }>) {
  catalog.nodes.find.mockReturnValue({ toArray: async () => nodes });
}

function expectNothingWritten() {
  expect(registry.paths()).toEqual([]);
  expect(catalog.nodes.bulkWrite).not.toHaveBeenCalled();
  expect(catalog.nodePackages.updateOne).not.toHaveBeenCalled();
  expect(catalog.notify).not.toHaveBeenCalled();
}

const spec = (version: number): Spec => ({
  _id: "echo_package",
  version,
  node: "echo_node",
});

beforeEach(() => {
  registry.clear();
  for (const mock of [
    ...Object.values(catalog.nodePackages),
    ...Object.values(catalog.nodes),
    catalog.notify,
    catalog.axios,
  ]) {
    mock.mockReset();
  }
  installed(null);
  existingNodes([]);
});

describe("the package catalog publish gate", () => {
  it.each(NODE_SOURCES)(
    "refuses Nodes of another package from $kind",
    async ({ source }) => {
      installed(2);
      existingNodes([{ _id: "echo_node", package: "open_router" }]);

      const publishing = publish(source(spec(3)));

      await expect(publishing).rejects.toMatchObject({
        message: "Nodes belong to other packages",
        details: ["echo_node: open_router"],
      });
      expectNothingWritten();
    }
  );

  it.each(
    SOURCES.flatMap((row) => [
      { ...row, current: 4 },
      // the periodic update skips the installed version instead (below)
      ...(row.kind === "update" ? [] : [{ ...row, current: 3 }]),
    ])
  )(
    "refuses version 3 from $kind when version $current is installed",
    async ({ source, current }) => {
      installed(current);

      const publishing = publish(source(spec(3)));

      await expect(publishing).rejects.toThrow(
        `Package echo_package already has version ${current}; publish a greater version`
      );
      expectNothingWritten();
    }
  );

  it.each([...SOURCES, ADD])(
    "refuses the built-in core package from $kind",
    async ({ source }) => {
      const publishing = publish(source({ ...spec(3), _id: "core" }));

      await expect(publishing).rejects.toThrow(
        "core is built into Piper and can't be uploaded"
      );
      expectNothingWritten();
    }
  );

  it.each([
    ...SOURCES.map((row) => ({ ...row, current: 2 as number | null })),
    { ...ADD, current: null },
  ])(
    "publishes a valid version from $kind to the registry and the catalog",
    async ({ source, files, writesNodes, current }) => {
      installed(current);

      const published = await publish(source(spec(3)));

      expect(published).toMatchObject({
        nodes: writesNodes ? ["echo_node"] : [],
        skipped: false,
      });
      expect(registry.paths().sort()).toEqual(files);
      expect(catalog.nodes.bulkWrite).toHaveBeenCalledTimes(
        writesNodes ? 1 : 0
      );
      expect(catalog.nodePackages.updateOne).toHaveBeenCalledWith(
        { _id: "echo_package" },
        {
          $set: expect.objectContaining({
            _id: "echo_package",
            version: 3,
            cursor: "fixed-cursor",
          }),
        },
        { upsert: true }
      );
      const [[, { $set }]] = catalog.nodePackages.updateOne.mock.calls;
      expect($set).not.toHaveProperty("nodes");
      expect(catalog.notify).toHaveBeenCalledWith(
        "packages",
        "package_updated",
        expect.objectContaining({ nodePackage: "echo_package" })
      );
    }
  );

  it("stamps published Nodes with their package and locks them", async () => {
    const yaml = YAML.stringify(plainPackage(spec(3)));

    await publish({ kind: "yaml", yaml });

    const [[bulk]] = catalog.nodes.bulkWrite.mock.calls;
    expect(bulk).toEqual([
      {
        updateOne: {
          filter: { _id: "echo_node" },
          update: {
            $set: expect.objectContaining({
              _id: "echo_node",
              package: "echo_package",
              locked: true,
            }),
          },
          upsert: true,
        },
      },
    ]);
  });

  it("resumes an archive whose catalog write failed after the registry", async () => {
    installed(2);
    catalog.nodePackages.updateOne.mockRejectedValueOnce(new Error("down"));
    await expect(
      publish({ kind: "archive", data: zip(spec(3)) })
    ).rejects.toThrow("down");

    const published = await publish({ kind: "archive", data: zip(spec(3)) });

    expect(published.nodes).toEqual(["echo_node"]);
    expect(catalog.nodePackages.updateOne).toHaveBeenCalledTimes(2);
    expect(registry.paths()).toHaveLength(3);
  });

  it("refuses a different archive under a version complete in the registry", async () => {
    installed(2);
    await registry.put("echo_package", 3, "package.yaml", Buffer.from("x"));

    const publishing = publish({ kind: "archive", data: zip(spec(3)) });

    await expect(publishing).rejects.toThrow(
      "Package echo_package version 3 is already in the registry; publish a greater version"
    );
    expect(registry.paths()).toEqual(["echo_package/3/package.yaml"]);
  });

  it("skips the installed version on the periodic update", async () => {
    installed(3);
    const nodePackage = toInstance(plainPackage(spec(3)), NodePackage);

    const published = await publish({ kind: "update", nodePackage });

    expect(published.skipped).toBe(true);
    expectNothingWritten();
  });

  it("refuses adding a package that is installed already", async () => {
    installed(1);

    const publishing = publish(ADD.source(spec(3)));

    await expect(publishing).rejects.toThrow(
      "Package echo_package already exists"
    );
    expectNothingWritten();
  });

  it("refuses editing a package that isn't installed", async () => {
    const publishing = publish(SOURCES[4].source(spec(3)));

    await expect(publishing).rejects.toThrow("Package echo_package not found");
    expectNothingWritten();
  });

  it.each([
    { kind: "yaml", yaml: YAML.stringify(described(spec(3))) },
    {
      kind: "update",
      nodePackage: toInstance(described(spec(3)), NodePackage),
    },
  ] as PackageSource[])(
    "refuses a package without Nodes from $kind",
    async (source) => {
      const publishing = publish(source);

      await expect(publishing).rejects.toThrow("Package has no nodes");
      expectNothingWritten();
    }
  );

  it("refuses a package that breaks the schema with one error format", async () => {
    const yaml = YAML.stringify(plainPackage({ ...spec(3), _id: "Echo!" }));

    const publishing = publish({ kind: "yaml", yaml });

    await expect(publishing).rejects.toMatchObject({
      message: "Node package schema invalid",
      details: ['/_id: must match pattern "^[a-z0-9_]{3,40}$"'],
    });
    expectNothingWritten();
  });
});
