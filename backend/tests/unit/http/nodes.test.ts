import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { hasInputOf } from "packages/nodes/accepts";
import { beforeEach, describe, expect, it } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([
    () => import("api/nodes/list"),
    () => import("api/nodes/get-node"),
  ]);
});

describe("node catalog reads", () => {
  it("leaves out a legacy catalog entry of a node", async () => {
    httpDoubles.nodes.findOne.mockResolvedValue({
      _id: "echo_node",
      title: "Echo",
      catalog: { _id: "echo_node", version: 1 },
    });

    const response = await context.request.get("/api/nodes/echo_node");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ _id: "echo_node", title: "Echo" });
  });

  it("returns 404 for a missing node", async () => {
    httpDoubles.nodes.findOne.mockResolvedValue(null);

    const response = await context.request.get("/api/nodes/missing");

    expect(response.status).toBe(404);
  });
});

describe("Script Node in the catalog", () => {
  it("is listed first in the catalog without any package installed", async () => {
    httpDoubles.nodesCursor.toArray.mockResolvedValue([
      { _id: "echo_node", title: "Echo" },
    ]);

    const response = await context.request.get("/api/nodes");

    expect(response.status).toBe(200);
    expect(response.body.map(({ _id }) => _id)).toEqual([
      "script",
      "echo_node",
    ]);
  });

  it("lists each node with the title of its Node Package", async () => {
    httpDoubles.nodesCursor.toArray.mockResolvedValue([
      { _id: "echo_node", title: "Echo", package: "artworks" },
      { _id: "lone_node", title: "Lone", package: "removed_package" },
    ]);
    httpDoubles.nodePackages.find.mockReturnValue({
      toArray: async () => [{ _id: "artworks", title: "ArtWorks" }],
    });

    const response = await context.request.get("/api/nodes?search=zz");

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        _id: "echo_node",
        title: "Echo",
        package: "artworks",
        packageTitle: "ArtWorks",
      },
      { _id: "lone_node", title: "Lone", package: "removed_package" },
    ]);
  });

  it("is left out when filtering by accepted input types", async () => {
    httpDoubles.nodesCursor.toArray.mockResolvedValue([
      { _id: "upscale", title: "Upscale" },
    ]);

    const response = await context.request.get(
      "/api/nodes?accepts=image,image[]"
    );

    expect(response.status).toBe(200);
    expect(response.body.map(({ _id }) => _id)).toEqual(["upscale"]);
    expect(httpDoubles.nodes.find).toHaveBeenCalledWith(
      { $expr: hasInputOf(["image", "image[]"]) },
      expect.anything()
    );
  });

  it("is left out of a search its title doesn't match", async () => {
    httpDoubles.nodesCursor.toArray.mockResolvedValue([]);

    const response = await context.request.get("/api/nodes?search=en");

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it("is placed with no inputs or outputs, an inline script and no isolation", async () => {
    const response = await context.request.get("/api/nodes/script");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: "script",
      source: "script",
      inputs: {},
      outputs: {},
    });
    expect(response.body.script).toContain("export async function run");
    expect(response.body.isolated).toBeUndefined();
    expect(httpDoubles.nodes.findOne).not.toHaveBeenCalled();
  });
});
