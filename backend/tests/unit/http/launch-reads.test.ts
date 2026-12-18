import { httpDoubles, liveState } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import { launchFixture } from "../../fixtures/launch";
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

  it("serves the data of an input given by its default from the live pipeline (#950)", async () => {
    const live = launchFixture();
    live._id = "launch-1";
    await liveState.create(live, []);
    httpDoubles.launches.findOne.mockResolvedValue({
      ...STORED,
      inputs: {
        text: { title: "Text", type: "string", fromDefault: true },
        count: { title: "Count", type: "integer", data: { value: 9 } },
      },
    });

    const response = await context.request
      .get("/api/launches/launch-1")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.inputs).toEqual({
      text: { title: "Text", type: "string", data: { value: "default text" } },
      count: { title: "Count", type: "integer", data: { value: 9 } },
    });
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

  it("lists an input given by its default as a marker without data (#950)", async () => {
    const { environment: _environment, ...listed } = STORED;
    httpDoubles.launchesCursor.toArray.mockResolvedValue([
      {
        ...listed,
        inputs: {
          ...listed.inputs,
          text: { title: "Text", type: "string", fromDefault: true },
        },
      },
    ]);

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body[0].inputs).toEqual({
      ...STORED.inputs,
      text: { title: "Text", type: "string", fromDefault: true },
    });
  });

  it("lists Launches with their outputs, reading only the fields a list shows", async () => {
    const { environment: _environment, ...listed } = STORED;
    httpDoubles.launchesCursor.toArray.mockResolvedValue([listed]);

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(response.body[0].outputs).toEqual(STORED.outputs);
    expect(response.body[0]).not.toHaveProperty("pipeline");
    const { projection } = httpDoubles.launches.find.mock.calls[0][1];
    expect(projection).toMatchObject({ outputs: 1, inputs: 1, status: 1 });
    for (const field of [
      "environment",
      "pipeline",
      "archived",
      "launchRequest",
    ]) {
      expect(projection).not.toHaveProperty(field);
    }
  });

  it("gives each finished listed Launch its duration from one ClickHouse read", async () => {
    await liveState.markRunRecorded("launch-1", "done");
    await liveState.markRunRecorded("launch-2", "done");
    httpDoubles.launchesCursor.toArray.mockResolvedValue([
      { ...STORED, launchedAt: HTTP_TEST_TIME.toISOString() },
      { ...STORED, _id: "launch-2", launchedAt: HTTP_TEST_TIME.toISOString() },
    ]);
    httpDoubles.clickhouse.query.mockResolvedValue({
      json: async () => [{ launch: "launch-1", fromStart: 42 }],
    });

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.map(({ _id, fromStart }) => [_id, fromStart])).toEqual(
      [
        ["launch-1", 42],
        ["launch-2", undefined],
      ]
    );
    expect(httpDoubles.clickhouse.query).toHaveBeenCalledTimes(1);
    expect(
      httpDoubles.clickhouse.query.mock.calls[0][0].query_params.launches
    ).toEqual(["launch-1", "launch-2"]);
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
