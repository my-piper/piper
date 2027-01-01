import { history, httpDoubles, liveState } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import { launchFixture } from "../../fixtures/launch";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A Launch as stored: each input and output keeps its `type` beside `data`.
const STORED = {
  _id: "launch-1",
  launchedBy: { _id: "owner-user" },
  project: { _id: "project-http", createdBy: { _id: "owner-user" } },
  launchedAt: HTTP_TEST_TIME,
  environment: { variables: { OPENAI_KEY: "ciphertext" } },
  launchRequest: { inputs: { prompt: "a cat" } },
  archived: { outputs: {}, outputData: {} },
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

// what makes a Launch another user's, of a Project nobody here may open
const FOREIGN = { launchedBy: { _id: "other-user" }, project: null };

const TEAM_SUMMARY = { prefix: "team", slug: "summary" };

// a Child Launch, of parent1 unless `changes` say otherwise
function child(_id: string, changes: object = {}) {
  return { ...STORED, _id, parent: "parent1", ...changes };
}

function idsOf({ body }: { body: { _id: string }[] }) {
  return body.map(({ _id }) => _id);
}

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
    history.seed(STORED);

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
    history.seed({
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
    history.seed(STORED);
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
    history.seed(STORED);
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
    history.seed(STORED);

    const response = await context.request
      .get("/api/launches/launch-1")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty("environment");
  });

  it("lists an input given by its default as a marker without data (#950)", async () => {
    history.seed({
      ...STORED,
      inputs: {
        ...STORED.inputs,
        text: { title: "Text", type: "string", fromDefault: true },
      },
    });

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
    history.seed(STORED);
    const list = vi.spyOn(history, "list");

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(response.body[0].outputs).toEqual(STORED.outputs);
    expect(response.body[0]).not.toHaveProperty("pipeline");
    const [read] = await list.mock.results[0].value;
    expect(read).toHaveProperty("inputs");
    for (const field of ["environment", "archived", "launchRequest"]) {
      expect(read).not.toHaveProperty(field);
      expect(response.body[0]).not.toHaveProperty(field);
    }
  });

  it("gives each finished listed Launch its duration from one ClickHouse read", async () => {
    await liveState.markRunRecorded("launch-1", "done");
    await liveState.markRunRecorded("launch-2", "done");
    history.seed(STORED, { ...STORED, _id: "launch-2" });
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
    history.seed(
      child("launch-called", { parentNode: "call_summary" }),
      child("launch-other-node", { parentNode: "call_other" }),
      child("launch-other-parent", {
        parent: "parent2",
        parentNode: "call_summary",
      })
    );

    const response = await context.request
      .get("/api/launches")
      .query({ parent: "parent1", parentNode: "call_summary" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(["launch-called"]);
  });

  it("lists every Child Launch of a parent the user may read", async () => {
    history.seed(
      { ...STORED, _id: "parent1" },
      child("launch-own"),
      child("launch-foreign", FOREIGN),
      child("launch-other-parent", { parent: "parent2" })
    );

    const response = await context.request
      .get("/api/launches")
      .query({ parent: "parent1" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(["launch-own", "launch-foreign"]);
  });

  it("keeps the visibility filter on the children of a hidden parent", async () => {
    history.seed(
      { ...STORED, _id: "parent1", ...FOREIGN },
      child("launch-own"),
      child("launch-foreign", FOREIGN)
    );

    const response = await context.request
      .get("/api/launches")
      .query({ parent: "parent1" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(["launch-own"]);
  });

  it("rejects a node filter with spaces", async () => {
    const read = vi.spyOn(history, "list");

    const response = await context.request
      .get("/api/launches")
      .query({ parent: "parent1", parentNode: "a b" })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(read).not.toHaveBeenCalled();
  });

  it("lists a Deploy's calls, top-level and nested together", async () => {
    history.seed(
      { ...STORED, _id: "prefixed", deploy: TEAM_SUMMARY },
      child("prefixed-nested", { deploy: TEAM_SUMMARY }),
      { ...STORED, _id: "plain", deploy: { prefix: null, slug: "summary" } },
      child("plain-nested", { deploy: { prefix: null, slug: "summary" } }),
      {
        ...STORED,
        _id: "other-slug",
        deploy: { prefix: "team", slug: "other" },
      },
      STORED
    );

    const response = await context.request
      .get("/api/launches")
      .query({ deploy: "team/summary" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(["prefixed", "prefixed-nested"]);
  });

  it("lists an unprefixed Deploy's top-level calls only", async () => {
    history.seed(
      { ...STORED, _id: "prefixed", deploy: TEAM_SUMMARY },
      child("prefixed-nested", { deploy: TEAM_SUMMARY }),
      { ...STORED, _id: "plain", deploy: { prefix: null, slug: "summary" } },
      child("plain-nested", { deploy: { prefix: null, slug: "summary" } }),
      {
        ...STORED,
        _id: "other-slug",
        deploy: { prefix: "team", slug: "other" },
      },
      STORED
    );

    const response = await context.request
      .get("/api/launches")
      .query({ deploy: "summary", parent: "null" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(idsOf(response)).toEqual(["plain"]);
  });

  it("rejects a Deploy filter with more than a prefix and a slug", async () => {
    const read = vi.spyOn(history, "list");

    const response = await context.request
      .get("/api/launches")
      .query({ deploy: "a/b/c" })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(read).not.toHaveBeenCalled();
  });

  it("reads as many Launches as the page size asks", async () => {
    history.seed(
      ...Array.from({ length: 30 }, (_, i) => ({
        ...STORED,
        _id: `launch-${i}`,
      }))
    );

    const response = await context.request
      .get("/api/launches")
      .query({ limit: "24" })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(24);
  });

  it("reads 20 Launches without a page size", async () => {
    history.seed(
      ...Array.from({ length: 30 }, (_, i) => ({
        ...STORED,
        _id: `launch-${i}`,
      }))
    );

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(20);
  });

  it.each(["0", "101", "2.5", "many"])(
    "rejects the page size %s",
    async (limit) => {
      const read = vi.spyOn(history, "list");

      const response = await context.request
        .get("/api/launches")
        .query({ limit })
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(read).not.toHaveBeenCalled();
    }
  );
});
