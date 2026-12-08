import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

// A Launch as stored: each input and output keeps its `type` beside `data`.
const STORED = {
  _id: "launch-1",
  launchedBy: { _id: "owner-user" },
  project: { _id: "project-http", createdBy: { _id: "owner-user" } },
  environment: { variables: { OPENAI_KEY: "ciphertext" } },
  inputs: {
    prompt: { type: "string", title: "Prompt", data: { value: "a cat" } },
  },
  outputs: {
    picture: {
      type: "image",
      title: "Picture",
      data: { format: "png", url: "https://cdn/a.png", width: 2, height: 1 },
    },
    tags: { type: "string[]", title: "Tags", data: { value: "a, b" } },
  },
};

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([
    () => import("api/launches/get-launch"),
    () => import("api/launches/list"),
  ]);
});

describe("reading Launches", () => {
  it("answers a Launch with the data of its inputs and outputs", async () => {
    httpDoubles.launches.findOne.mockResolvedValue(STORED);

    const response = await context.request
      .get("/api/launches/launch-1")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.inputs).toEqual(STORED.inputs);
    expect(response.body.outputs).toEqual(STORED.outputs);
  });

  it("shows the current name of who launched a Launch", async () => {
    httpDoubles.launches.findOne.mockResolvedValue(STORED);
    httpDoubles.usersCursor.toArray.mockResolvedValue([
      { _id: "owner-user", name: "Olivia Owner" },
    ]);

    const response = await context.request
      .get("/api/launches/launch-1")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.launchedBy).toEqual({
      _id: "owner-user",
      name: "Olivia Owner",
    });
  });

  it("shows the current name of who launched each listed Launch", async () => {
    const { environment: _environment, ...listed } = STORED;
    httpDoubles.launchesCursor.toArray.mockResolvedValue([listed]);
    httpDoubles.usersCursor.toArray.mockResolvedValue([
      { _id: "owner-user", name: "Olivia Owner" },
    ]);

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body[0].launchedBy).toEqual({
      _id: "owner-user",
      name: "Olivia Owner",
    });
  });

  it("leaves the environment out of a Launch", async () => {
    httpDoubles.launches.findOne.mockResolvedValue(STORED);

    const response = await context.request
      .get("/api/launches/launch-1")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty("environment");
  });

  it("lists Launches with their outputs, never reading the environment", async () => {
    const { environment: _environment, ...listed } = STORED;
    httpDoubles.launchesCursor.toArray.mockResolvedValue([listed]);

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(response.body[0].outputs).toEqual(STORED.outputs);
    expect(httpDoubles.launches.find.mock.calls[0][1]).toEqual({
      projection: { environment: 0 },
    });
  });

  it("lists the Child Launches one node of a parent started", async () => {
    const response = await context.request
      .get("/api/launches")
      .query({ parent: "parent1", parentNode: "call_summary" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.launches.find.mock.calls[0][0]).toMatchObject({
      parent: "parent1",
      parentNode: "call_summary",
    });
  });

  it("lists every Child Launch of a parent the user may read", async () => {
    httpDoubles.launches.findOne.mockResolvedValue({
      _id: "parent1",
      launchedBy: { _id: "owner-user" },
    });

    const response = await context.request
      .get("/api/launches")
      .query({ parent: "parent1" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.launches.find.mock.calls[0][0]).toEqual({
      parent: "parent1",
    });
  });

  it("keeps the visibility filter on the children of a hidden parent", async () => {
    httpDoubles.launches.findOne.mockResolvedValue(null);

    const response = await context.request
      .get("/api/launches")
      .query({ parent: "parent1" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.launches.find.mock.calls[0][0]).toHaveProperty("$or");
  });

  it("rejects a node filter with spaces", async () => {
    const response = await context.request
      .get("/api/launches")
      .query({ parent: "parent1", parentNode: "a b" })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.launches.find).not.toHaveBeenCalled();
  });

  it("lists a Deploy's calls, top-level and nested together", async () => {
    const response = await context.request
      .get("/api/launches")
      .query({ deploy: "team/summary" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    const [query] = httpDoubles.launches.find.mock.calls[0];
    expect(query).toMatchObject({
      "deploy.prefix": "team",
      "deploy.slug": "summary",
    });
    expect(query).not.toHaveProperty("parent");
  });

  it("lists an unprefixed Deploy's top-level calls only", async () => {
    const response = await context.request
      .get("/api/launches")
      .query({ deploy: "summary", parent: "null" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.launches.find.mock.calls[0][0]).toMatchObject({
      "deploy.prefix": null,
      "deploy.slug": "summary",
      parent: null,
    });
  });

  it("rejects a Deploy filter with more than a prefix and a slug", async () => {
    const response = await context.request
      .get("/api/launches")
      .query({ deploy: "a/b/c" })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.launches.find).not.toHaveBeenCalled();
  });

  it("reads as many Launches as the page size asks", async () => {
    const response = await context.request
      .get("/api/launches")
      .query({ limit: "24" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.launchesCursor.limit).toHaveBeenCalledExactlyOnceWith(
      24
    );
  });

  it("reads 20 Launches without a page size", async () => {
    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.launchesCursor.limit).toHaveBeenCalledExactlyOnceWith(
      20
    );
  });

  it.each(["0", "101", "2.5", "many"])(
    "rejects the page size %s",
    async (limit) => {
      const response = await context.request
        .get("/api/launches")
        .query({ limit })
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.launches.find).not.toHaveBeenCalled();
    }
  );
});
