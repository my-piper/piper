import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { launchFixture } from "../../fixtures/launch";
import { toPlain } from "utils/transform";
import { beforeEach, describe, expect, it } from "vitest";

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

let context: Awaited<ReturnType<typeof createHttpApp>>;

function get(path: string) {
  return context.request
    .get(`/api/launches/${LAUNCH_ID}${path}`)
    .set("user-token", userToken("launcher-user"));
}

beforeEach(async () => {
  const scenario = httpScenario();
  scenario.users.set("launcher-user", httpUserFixture("launcher-user"));
  httpDoubles.launches.findOne.mockImplementation(async ({ _id }) =>
    _id === LAUNCH_ID ? structuredClone(ARCHIVED) : null
  );
  httpDoubles.launchNodes.findOne.mockImplementation(async ({ _id }) =>
    _id === ECHO_NODE._id ? structuredClone(ECHO_NODE) : null
  );
  httpDoubles.launchNodesCursor.toArray.mockResolvedValue([ECHO_NODE]);
  httpDoubles.pipelineSnapshots.findOne.mockImplementation(async ({ _id }) =>
    _id === "pipeline-hash"
      ? { _id, pipeline: structuredClone(PIPELINE) }
      : null
  );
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
    await get("");

    expect(httpDoubles.pipelineSnapshots.findOne).toHaveBeenCalledWith(
      { _id: "pipeline-hash" },
      { projection: { pipeline: 1 } }
    );
  });

  it("reads only the pipeline's outputs of the snapshot for its state", async () => {
    await get("/state");

    expect(httpDoubles.pipelineSnapshots.findOne).toHaveBeenCalledWith(
      { _id: "pipeline-hash" },
      { projection: { "pipeline.outputs": 1 } }
    );
  });

  it("serves its data without reading the snapshot", async () => {
    const response = await get("/data");

    expect(response.status).toBe(200);
    expect(httpDoubles.pipelineSnapshots.findOne).not.toHaveBeenCalled();
  });

  it("answers 404 for its state when its snapshot is gone, never untyped outputs", async () => {
    httpDoubles.pipelineSnapshots.findOne.mockResolvedValue(null);

    const response = await get("/state");

    expect(response.status).toBe(404);
  });

  it("serves the Launch without a pipeline when its snapshot is gone", async () => {
    httpDoubles.pipelineSnapshots.findOne.mockResolvedValue(null);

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
    httpDoubles.launchNodes.findOne.mockResolvedValue({
      ...ECHO_NODE,
      inputs: { text: "hello" },
      inputDefaults: { count: "count", enabled: "enabled" },
    });

    const response = await get("/echo_node/inputs");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ text: "hello", count: 5, enabled: true });
    expect(httpDoubles.pipelineSnapshots.findOne).toHaveBeenCalledWith(
      { _id: "pipeline-hash" },
      { projection: { "pipeline.inputs": 1, "pipeline.nodes": 1 } }
    );
  });

  it("serves a Node's inputs as stored when its snapshot is gone (#950)", async () => {
    httpDoubles.launchNodes.findOne.mockResolvedValue({
      ...ECHO_NODE,
      inputDefaults: { count: "count" },
    });
    httpDoubles.pipelineSnapshots.findOne.mockResolvedValue(null);

    const response = await get("/echo_node/inputs");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ text: "hello" });
  });

  it("serves truncated inputs as stored, without reading the snapshot (#950)", async () => {
    // the archive drops inputDefaults with the inputs it truncates
    httpDoubles.launchNodes.findOne.mockResolvedValue({
      ...ECHO_NODE,
      inputs: { truncated: true, size: 99 },
    });

    const response = await get("/echo_node/inputs");

    expect(response.body).toEqual({ truncated: true, size: 99 });
    expect(httpDoubles.pipelineSnapshots.findOne).not.toHaveBeenCalled();
  });

  it("serves the data of an input given by its default from the snapshot's pipeline (#950)", async () => {
    httpDoubles.launches.findOne.mockResolvedValue({
      ...structuredClone(ARCHIVED),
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
    httpDoubles.launches.findOne.mockResolvedValue({
      ...structuredClone(ARCHIVED),
      inputs: { text: { title: "Text", type: "string", fromDefault: true } },
    });
    httpDoubles.pipelineSnapshots.findOne.mockResolvedValue(null);

    const response = await get("");

    expect(response.body.inputs).toEqual({
      text: { title: "Text", type: "string", fromDefault: true },
    });
  });

  it("keeps an input whose default its type cannot read a marker and serves the Launch (#950)", async () => {
    // the snapshot's "text" default is not JSON
    httpDoubles.launches.findOne.mockResolvedValue({
      ...structuredClone(ARCHIVED),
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
    httpDoubles.launches.findOne.mockImplementation(
      async ({ _id, archived }) =>
        _id === LAUNCH_ID && !archived ? structuredClone(ARCHIVED) : null
    );

    const response = await get("/state");

    expect(response.status).toBe(404);
  });
});

// archived before snapshots (#941): the pipeline is on the Launch itself
describe("an archived Launch with its pipeline embedded", () => {
  beforeEach(() => {
    const { pipelineHash: _hash, ...embedded } = ARCHIVED;
    httpDoubles.launches.findOne.mockImplementation(async ({ _id }) =>
      _id === LAUNCH_ID
        ? structuredClone({ ...embedded, pipeline: PIPELINE })
        : null
    );
  });

  it("serves the embedded pipeline with the Launch", async () => {
    const response = await get("");

    expect(response.status).toBe(200);
    expect(response.body.pipeline.nodes).toHaveProperty("echo_node");
    expect(httpDoubles.pipelineSnapshots.findOne).not.toHaveBeenCalled();
  });

  it("types its state's outputs by the embedded pipeline", async () => {
    const response = await get("/state");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ outputs: { result: { "a.b": 1 } } });
    expect(httpDoubles.pipelineSnapshots.findOne).not.toHaveBeenCalled();
  });
});
