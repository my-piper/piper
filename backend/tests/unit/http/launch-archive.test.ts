import { history } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { liveState, liveStore } from "../../helpers/live-state";
import { httpScenario } from "../../helpers/http-scenario";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { launchFixture } from "../../fixtures/launch";
import { toPlain } from "utils/transform";
import { beforeEach, describe, expect, it, vi } from "vitest";

const LAUNCH_ID = "launch-test";

const PIPELINE = toPlain(launchFixture().pipeline) as Record<string, unknown>;

// A finished Launch whose live state is gone: the routes serve its archive
// from Mongo (ADR 0025), its pipeline from a snapshot (ADR 0027). The live
// state is empty in every test here.
const ARCHIVED = {
  _id: LAUNCH_ID,
  launchedAt: new Date("2026-01-02T03:04:00.000Z"),
  launchedBy: { _id: "launcher-user" },
  project: { _id: "project-http", createdBy: { _id: "owner-user" } },
  pipelineHash: "pipeline-hash",
  errors: ["Execution timeout"],
  failures: [{ node: "echo_node", message: "Execution timeout" }],
  status: "error",
  archived: {
    at: new Date("2026-01-02T03:05:00.000Z"),
    outputs: { result: '{"a.b":1}' },
    outputData: { result: { type: "json", value: { "a.b": 1 } } },
  },
};

const ECHO_NODE = {
  _id: `${LAUNCH_ID}:echo_node`,
  launch: LAUNCH_ID,
  node: "echo_node",
  status: { state: "done" },
  state: { round: 2 },
  progress: { total: 2, success: 2 },
  inputs: { text: "hello" },
  outputs: { result: '{"a.b":1}' },
  children: null,
  logs: { lines: [{ level: "info", message: "hi", ts: 1 }], dropped: 0 },
};

// the archive without its snapshot, which expired
function seedWithoutSnapshot({ launch = {}, node = {} } = {}) {
  history.clear();
  history.seed({ ...ARCHIVED, ...launch });
  history.seedNode({ ...ECHO_NODE, ...node });
}

let context: Awaited<ReturnType<typeof createHttpApp>>;

function get(path: string) {
  return context.request
    .get(`/api/launches/${LAUNCH_ID}${path}`)
    .set("user-token", userToken("launcher-user"));
}

beforeEach(async () => {
  const scenario = httpScenario();
  scenario.users.set("launcher-user", httpUserFixture("launcher-user"));
  history.seed(ARCHIVED);
  history.seedNode(ECHO_NODE);
  history.seedPipeline(PIPELINE, "pipeline-hash");
  context = await createHttpApp([() => import("api/launches")]);
});

describe("an archived Launch", () => {
  it("serves its state with the archived outputs and public errors", async () => {
    const response = await get("/state");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      errors: ["Execution timeout"],
      outputs: { result: { "a.b": 1 } },
    });
  });

  it("serves its data with the archived output data", async () => {
    const response = await get("/data");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      errors: ["Execution timeout"],
      outputs: { result: { value: { "a.b": 1 } } },
    });
  });

  it("serves the archived pipeline with the Launch, without the archive itself", async () => {
    const response = await get("");

    expect(response.status).toBe(200);
    expect(response.body.pipeline.nodes).toHaveProperty("echo_node");
    expect(response.body).not.toHaveProperty("archived");
    expect(response.body).not.toHaveProperty("pipelineHash");
  });

  it("reads the whole snapshot for the Launch's pipeline", async () => {
    const response = await get("");

    expect(response.body.pipeline).toEqual(PIPELINE);
  });

  it("reads only the pipeline's outputs of the snapshot for its state", async () => {
    const readPipeline = vi.spyOn(history, "readPipeline");

    await get("/state");

    expect(readPipeline).toHaveBeenCalledExactlyOnceWith("pipeline-hash", [
      "outputs",
    ]);
  });

  it("serves its data without reading the snapshot", async () => {
    const readPipeline = vi.spyOn(history, "readPipeline");

    const response = await get("/data");

    expect(response.status).toBe(200);
    expect(readPipeline).not.toHaveBeenCalled();
  });

  it("answers 404 for its state when its snapshot is gone, never untyped outputs", async () => {
    seedWithoutSnapshot();

    const response = await get("/state");

    expect(response.status).toBe(404);
  });

  it("serves the Launch without a pipeline when its snapshot is gone", async () => {
    seedWithoutSnapshot();

    const response = await get("");

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty("pipeline");
  });

  it.each([
    { path: "/echo_node/status", body: ECHO_NODE.status },
    { path: "/nodes/echo_node/state", body: ECHO_NODE.state },
    { path: "/echo_node/progress", body: ECHO_NODE.progress },
    { path: "/echo_node/outputs", body: ECHO_NODE.outputs },
  ])("serves a Node's archived $path", async ({ path, body }) => {
    const response = await get(path);

    expect(response.status).toBe(200);
    expect(JSON.parse(response.text as string)).toEqual(body);
  });

  it("serves a Node's archived inputs", async () => {
    const response = await get("/echo_node/inputs");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ text: "hello" });
  });

  it("serves a Node's inputs held as a pipeline default from the snapshot (#950)", async () => {
    history.seedNode({
      ...ECHO_NODE,
      inputs: { text: "hello" },
      inputDefaults: { count: "count", enabled: "enabled" },
    });
    const readPipeline = vi.spyOn(history, "readPipeline");

    const response = await get("/echo_node/inputs");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ text: "hello", count: 5, enabled: true });
    expect(readPipeline).toHaveBeenCalledExactlyOnceWith("pipeline-hash", [
      "inputs",
      "nodes",
    ]);
  });

  it("serves a Node's default inputs while the archive is not complete (#1161)", async () => {
    history.clear();
    history.seed({ ...ARCHIVED, archived: undefined });
    history.seedPipeline(PIPELINE, "pipeline-hash");
    history.seedNode({ ...ECHO_NODE, inputDefaults: { count: "count" } });

    const response = await get("/echo_node/inputs");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ text: "hello", count: 5 });
  });

  it("serves a Node's inputs as stored when its snapshot is gone (#950)", async () => {
    seedWithoutSnapshot({ node: { inputDefaults: { count: "count" } } });

    const response = await get("/echo_node/inputs");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ text: "hello" });
  });

  it("serves truncated inputs as stored, without reading the snapshot (#950)", async () => {
    // the archive drops inputDefaults with the inputs it truncates
    history.seedNode({
      ...ECHO_NODE,
      inputs: { truncated: true, size: 99 },
    });
    const readPipeline = vi.spyOn(history, "readPipeline");

    const response = await get("/echo_node/inputs");

    expect(response.body).toEqual({ truncated: true, size: 99 });
    expect(readPipeline).not.toHaveBeenCalled();
  });

  it("serves the data of an input given by its default from the snapshot's pipeline (#950)", async () => {
    history.seed({
      ...ARCHIVED,
      inputs: {
        text: { title: "Text", type: "string", fromDefault: true },
        count: { title: "Count", type: "integer", data: { value: 9 } },
      },
    });

    const response = await get("");

    expect(response.status).toBe(200);
    expect(response.body.inputs).toEqual({
      text: {
        title: "Text",
        type: "string",
        data: { value: "default text" },
      },
      count: { title: "Count", type: "integer", data: { value: 9 } },
    });
  });

  it("keeps an input given by its default a marker when its snapshot is gone (#950)", async () => {
    seedWithoutSnapshot({
      launch: {
        inputs: { text: { title: "Text", type: "string", fromDefault: true } },
      },
    });

    const response = await get("");

    expect(response.body.inputs).toEqual({
      text: { title: "Text", type: "string", fromDefault: true },
    });
  });

  it("keeps an input whose default its type cannot read a marker and serves the Launch (#950)", async () => {
    // the snapshot's "text" default is not JSON
    history.seed({
      ...ARCHIVED,
      inputs: {
        text: { title: "Text", type: "json", fromDefault: true },
        count: { title: "Count", type: "integer", data: { value: 9 } },
      },
    });

    const response = await get("");

    expect(response.status).toBe(200);
    expect(response.body.inputs).toEqual({
      text: { title: "Text", type: "json", fromDefault: true },
      count: { title: "Count", type: "integer", data: { value: 9 } },
    });
  });

  it("serves no jobs: they are not archived", async () => {
    const response = await get("/nodes/echo_node/jobs");

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it("serves its Nodes' archived logs", async () => {
    const response = await get("/logs");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      available: true,
      logs: [{ node: "echo_node", message: "hi" }],
    });
  });

  it("answers 404 for its state once it is neither live nor archived", async () => {
    const { archived: _archived, ...unarchived } = ARCHIVED;
    history.seed(unarchived);

    const response = await get("/state");

    expect(response.status).toBe(404);
  });
});

// The live state can expire between two reads of one request: each route then answers what the archive holds, not what is missing.
describe("a Launch whose live state expires during a request", () => {
  const PATHS = [
    "",
    "/state",
    "/data",
    "/logs",
    "/echo_node/status",
    "/echo_node/progress",
    "/echo_node/inputs",
    "/echo_node/outputs",
  ];

  // it was live, with nothing of what the archive has
  const goLive = async () => {
    await liveState.create(
      Object.assign(launchFixture(), { _id: LAUNCH_ID }),
      []
    );
  };

  // the class of the application, which createHttpApp loads anew
  const appLiveState = async () =>
    (await import("packages/launches/live-state/live-state")).LaunchLiveState
      .prototype;

  it.each(PATHS)("right after it was found, on %s", async (path) => {
    const archived = await get(path);
    await goLive();
    const exists = vi
      .spyOn(await appLiveState(), "exists")
      .mockImplementationOnce(async () => {
        liveStore.clear();
        return true;
      });

    const response = await get(path);

    expect(exists).toHaveBeenCalled();
    expect(archived.status).toBe(200);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(archived.body);
  });

  it.each(["/state", "/data", "/logs", "/echo_node/inputs"])(
    "after the Launch itself was read, on %s",
    async (path) => {
      const archived = await get(path);
      await goLive();
      const launch = await liveState.get(LAUNCH_ID);
      const read = vi
        .spyOn(await appLiveState(), "get")
        .mockImplementationOnce(async () => {
          liveStore.clear();
          return launch;
        });

      const response = await get(path);

      expect(read).toHaveBeenCalled();
      expect(response.status).toBe(200);
      expect(response.body).toEqual(archived.body);
    }
  );
});
