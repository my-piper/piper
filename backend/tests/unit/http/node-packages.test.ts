import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";
import * as YAML from "yaml";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([
    () => import("api/node-packages/import-package"),
    () => import("api/node-packages/add-package"),
    () => import("api/node-packages/edit-package"),
    () => import("api/node-packages/delete-package"),
    () => import("api/node-packages/export-package"),
    () => import("api/node-packages/list"),
  ]);
});

function packageYaml(nodeId = "echo_node", version = 2) {
  return YAML.stringify({
    _id: "echo_package",
    version,
    title: "Echo package",
    description: "Echo nodes",
    nodes: {
      [nodeId]: {
        _id: nodeId,
        version: 3,
        title: "Echo",
        execution: "rapid",
        script: "export async function run() { return {}; }",
      },
    },
  });
}

describe("node package administration", () => {
  it("lists package node counts, including packages without nodes", async () => {
    httpDoubles.nodePackages.find.mockReturnValue({
      toArray: async () => [
        { _id: "echo_package", title: "Echo package", version: 2 },
        { _id: "empty_package", title: "Empty package", version: 1 },
      ],
    });
    httpDoubles.nodes.aggregate.mockReturnValue({
      toArray: async () => [
        { _id: "echo_package", count: 3 },
        { _id: "unrelated_package", count: 8 },
      ],
    });

    const response = await context.request
      .get("/api/node-packages")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { _id: "echo_package", title: "Echo package", version: 2, nodeCount: 3 },
      {
        _id: "empty_package",
        title: "Empty package",
        version: 1,
        nodeCount: 0,
      },
    ]);
  });

  it.each(["owner-user", "engineer-user"])(
    "rejects package listing by %s before reading counts",
    async (user) => {
      const response = await context.request
        .get("/api/node-packages")
        .set("user-token", userToken(user));

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("You aren't admin");
      expect(httpDoubles.nodePackages.find).not.toHaveBeenCalled();
      expect(httpDoubles.nodes.aggregate).not.toHaveBeenCalled();
    }
  );

  it.each(["owner-user", "engineer-user"])(
    "rejects a package import by %s before writing nodes",
    async (user) => {
      const response = await context.request
        .post("/api/node-packages/actions/import-package")
        .set("user-token", userToken(user))
        .send({ yaml: packageYaml() });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("You aren't admin");
      expect(httpDoubles.nodes.bulkWrite).not.toHaveBeenCalled();
    }
  );

  it.each(["owner-user", "engineer-user"])(
    "rejects a package deletion by %s",
    async (user) => {
      const response = await context.request
        .delete("/api/node-packages/echo_package")
        .set("user-token", userToken(user));

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("You aren't admin");
      expect(httpDoubles.nodePackages.deleteOne).not.toHaveBeenCalled();
    }
  );

  it("rejects a package whose node takes the Script Node id", async () => {
    const response = await context.request
      .post("/api/node-packages/actions/import-package")
      .set("user-token", userToken("admin-user"))
      .send({ yaml: packageYaml("script") });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Node id script is reserved");
    expect(httpDoubles.nodes.bulkWrite).not.toHaveBeenCalled();
  });

  it("stamps imported nodes with their package so export finds them", async () => {
    const response = await context.request
      .post("/api/node-packages/actions/import-package")
      .set("user-token", userToken("admin-user"))
      .send({ yaml: packageYaml() });

    expect(response.status).toBe(204);
    const [[bulk]] = httpDoubles.nodes.bulkWrite.mock.calls;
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

  it("refuses an import whose node belongs to another package", async () => {
    httpDoubles.nodesCursor.toArray.mockResolvedValue([
      { _id: "echo_node", package: "open_router" },
    ]);

    const response = await context.request
      .post("/api/node-packages/actions/import-package")
      .set("user-token", userToken("admin-user"))
      .send({ yaml: packageYaml() });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Nodes belong to other packages");
    expect(response.body.details).toEqual(["echo_node: open_router"]);
    expect(httpDoubles.nodes.bulkWrite).not.toHaveBeenCalled();
    expect(httpDoubles.nodePackages.updateOne).not.toHaveBeenCalled();
  });

  it.each([{ current: 2 }, { current: 3 }])(
    "refuses importing version 2 when version $current is installed",
    async ({ current }) => {
      httpDoubles.nodePackages.findOne.mockResolvedValue({
        _id: "echo_package",
        version: current,
      });

      const response = await context.request
        .post("/api/node-packages/actions/import-package")
        .set("user-token", userToken("admin-user"))
        .send({ yaml: packageYaml("echo_node", 2) });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(
        `Package echo_package already has version ${current}; publish a greater version`
      );
      expect(httpDoubles.nodes.bulkWrite).not.toHaveBeenCalled();
      expect(httpDoubles.nodePackages.updateOne).not.toHaveBeenCalled();
    }
  );

  it("imports a greater version over its own nodes", async () => {
    httpDoubles.nodePackages.findOne.mockResolvedValue({
      _id: "echo_package",
      version: 1,
    });
    httpDoubles.nodesCursor.toArray.mockResolvedValue([
      { _id: "echo_node", package: "echo_package" },
    ]);

    const response = await context.request
      .post("/api/node-packages/actions/import-package")
      .set("user-token", userToken("admin-user"))
      .send({ yaml: packageYaml("echo_node", 2) });

    expect(response.status).toBe(204);
    expect(httpDoubles.nodes.bulkWrite).toHaveBeenCalledOnce();
    expect(httpDoubles.nodePackages.updateOne).toHaveBeenCalledOnce();
  });
});

describe("editing a node package", () => {
  const description = {
    _id: "echo_package",
    title: "Echo package",
    description: "Echo nodes, renamed",
  };

  function edit(user: string, version: number) {
    return context.request
      .post("/api/node-packages/echo_package")
      .set("user-token", userToken(user))
      .send({ ...description, version });
  }

  it("rejects an edit by a non-admin before reading the package", async () => {
    const response = await edit("engineer-user", 3);

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("You aren't admin");
    expect(httpDoubles.nodePackages.findOne).not.toHaveBeenCalled();
  });

  it.each([{ version: 2 }, { version: 1 }])(
    "refuses an edit to version $version when version 2 is installed",
    async ({ version }) => {
      httpDoubles.nodePackages.findOne.mockResolvedValue({
        _id: "echo_package",
        version: 2,
      });

      const response = await edit("admin-user", version);

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(
        "Package echo_package already has version 2; publish a greater version"
      );
      expect(httpDoubles.nodePackages.updateOne).not.toHaveBeenCalled();
    }
  );

  it("stores an edit with a greater version and keeps the package's Nodes", async () => {
    httpDoubles.nodePackages.findOne.mockResolvedValue({
      _id: "echo_package",
      version: 2,
    });

    const response = await edit("admin-user", 3);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      ...description,
      version: 3,
      cursor: "http-generated-cursor",
    });
    expect(httpDoubles.nodes.bulkWrite).not.toHaveBeenCalled();
    expect(httpDoubles.nodePackages.updateOne).toHaveBeenCalledWith(
      { _id: "echo_package" },
      { $set: expect.not.objectContaining({ nodes: expect.anything() }) },
      { upsert: true }
    );
    expect(httpDoubles.notify).toHaveBeenCalledWith(
      "packages",
      "package_updated",
      expect.objectContaining({ nodePackage: "echo_package" })
    );
  });

  it("answers 404 for an edit of a package that isn't installed", async () => {
    const response = await edit("admin-user", 3);

    expect(response.status).toBe(404);
    expect(httpDoubles.nodePackages.updateOne).not.toHaveBeenCalled();
  });

  it("refuses adding a package whose id is taken", async () => {
    httpDoubles.nodePackages.findOne.mockResolvedValue({
      _id: "echo_package",
      version: 2,
    });

    const response = await context.request
      .post("/api/node-packages")
      .set("user-token", userToken("admin-user"))
      .send({ ...description, version: 1 });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("Package echo_package already exists");
    expect(httpDoubles.nodePackages.updateOne).not.toHaveBeenCalled();
  });
});
