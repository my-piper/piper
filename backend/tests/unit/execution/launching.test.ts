import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { toInstance, toPlain } from "utils/transform";
import { Launch } from "models/launch";
import { LaunchStartedEvent } from "models/events";
import { PipelineOutput } from "models/pipeline";
import {
  data,
  get,
  getPlain,
  kick,
  run,
  state,
} from "packages/launches/launching";
import { workerMetrics } from "packages/monitoring/worker-metrics";
import { beforeEach, describe, expect, it, vi } from "vitest";

// an empty zip: its end-of-central-directory record alone
const ZIP_BYTES = Buffer.concat([Buffer.from("PK\x05\x06"), Buffer.alloc(18)]);
vi.mock("utils/string", () => ({ sid: () => "fixed-launch" }));
vi.mock("ulid", () => ({ ulid: () => "fixed-cursor" }));

beforeEach(() => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
});

describe("launch persistence and scheduling", () => {
  it("persists a launch, initializes output metadata, and starts configured nodes", async () => {
    const source = launchFixture();
    source.scope.activated = false;

    const launch = await run(source);

    expect(launch).toBeInstanceOf(Launch);
    expect(launch._id).toBe("fixed-launch");
    expect(launch.cursor).toBe("fixed-cursor");
    expect(launch.launchedAt).toEqual(EXECUTION_TIME);
    expect(launch.parent).toBeNull();
    expect(toPlain(launch.outputs.get("result"))).toEqual({ type: "json" });
    expect(doubles.insertOne).toHaveBeenCalledOnce();
    expect(doubles.insertOne.mock.calls[0][0]).not.toHaveProperty("pipeline");
    expect(await liveState.getPlain(launch._id)).toEqual(
      JSON.parse(JSON.stringify(toPlain(launch)))
    );
    expect(
      await liveState.inputs(
        launch._id,
        "echo_node",
        launch.pipeline.nodes.get("echo_node").inputs
      )
    ).toEqual({ enabled: false, count: 0, text: "" });
    expect(doubles.plans.rapid).toHaveBeenCalledExactlyOnceWith(
      { launch: launch._id, node: "echo_node" },
      { jobId: expect.stringMatching(/^node-/) }
    );
    expect(doubles.plans.run).not.toHaveBeenCalled();
    expect(doubles.plans.inputs).toHaveBeenCalledWith(
      { launch: launch._id },
      { delay: 2000 }
    );
  });

  it("copies which pipeline output is the Launch Thumbnail", async () => {
    const source = launchFixture();
    const output = source.pipeline.outputs.get("result");
    source.pipeline.outputs = new Map([
      ["result", toInstance({ type: "json" }, PipelineOutput)],
      [
        "cover",
        toInstance({ ...output, launchThumbnail: true }, PipelineOutput),
      ],
    ]);

    const launch = await run(source);

    const { outputs } = toPlain(launch) as { outputs: object };
    expect(outputs).toStrictEqual({
      result: { type: "json" },
      cover: { type: "json", launchThumbnail: true },
    });
  });

  it("queues scoped launches without starting their nodes immediately", async () => {
    const source = launchFixture();

    const launch = await run(source);

    await liveState.beat(launch._id);
    expect(await liveState.scopeQueue("scope_test", 10)).toMatchObject({
      waiting: 1,
      live: [launch._id],
    });
    expect(doubles.plans.run).toHaveBeenCalledExactlyOnceWith(
      { launch: launch._id, scope: source.scope },
      { jobId: `run-${launch._id}` }
    );
    expect(doubles.plans.rapid).not.toHaveBeenCalled();
  });

  it("starts an unscoped launch when it is created", async () => {
    const source = launchFixture();
    source.scope.activated = false;

    const launch = await run(source);

    expect(launch.startedAt).toEqual(EXECUTION_TIME);
    expect((await liveState.get(launch._id)).startedAt).toEqual(EXECUTION_TIME);
  });

  it("stores the start time of a scoped launch when it is kicked", async () => {
    const launch = launchFixture();
    await liveState.create(launch, []);

    await kick(launch);

    expect(launch.startedAt).toEqual(EXECUTION_TIME);
    expect((await liveState.get(launch._id)).startedAt).toEqual(EXECUTION_TIME);
  });

  it("observes the scope wait of a scoped launch once when it starts", async () => {
    const observe = vi.spyOn(workerMetrics, "observeLaunchStarted");
    const launch = launchFixture();
    await liveState.create(launch, []);

    await kick(launch);
    await kick(launch);

    // launched at 03:04:00, started at 03:04:05
    expect(observe).toHaveBeenCalledExactlyOnceWith(5);
  });

  it("tells the launch room once when a scoped launch starts", async () => {
    const launch = launchFixture();
    launch.options.notify = false;
    await liveState.create(launch, []);

    await kick(launch);
    await kick(launch);

    expect(doubles.notify).toHaveBeenCalledExactlyOnceWith(
      `launch:${launch._id}`,
      "launch_started",
      new LaunchStartedEvent({ launch: launch._id, startedAt: EXECUTION_TIME })
    );
  });

  it("does not tell the launch room about an unscoped launch", async () => {
    const source = launchFixture();
    source.scope.activated = false;

    await run(source);

    expect(doubles.notify).not.toHaveBeenCalledWith(
      expect.anything(),
      "launch_started",
      expect.anything()
    );
  });

  it("starts a scoped launch whose start cannot be told", async () => {
    doubles.notify.mockImplementationOnce(() => {
      throw new Error("socket emitter down");
    });
    const launch = launchFixture();
    await liveState.create(launch, []);

    await kick(launch);

    expect((await liveState.get(launch._id)).startedAt).toEqual(EXECUTION_TIME);
    expect(doubles.plans.rapid).toHaveBeenCalledOnce();
  });

  it("does not start an interrupted launch whose turn comes late", async () => {
    const observe = vi.spyOn(workerMetrics, "observeLaunchStarted");
    const launch = launchFixture();
    await liveState.create(launch, []);
    await liveState.interrupt(launch._id, "caller_ended");

    await kick(launch);

    expect((await liveState.get(launch._id)).startedAt).toBeUndefined();
    expect(observe).not.toHaveBeenCalled();
    expect(doubles.plans.rapid).not.toHaveBeenCalled();
    expect(doubles.notify).not.toHaveBeenCalled();
  });

  it("observes no scope wait for an unscoped launch", async () => {
    const observe = vi.spyOn(workerMetrics, "observeLaunchStarted");
    const source = launchFixture();
    source.scope.activated = false;

    await run(source);

    expect(observe).not.toHaveBeenCalled();
  });

  it("uses an inclusive starting-node selection", async () => {
    const launch = launchFixture();
    launch.launchRequest.inclusive = { nodes: ["sink_node"] };

    await kick(launch);

    expect(doubles.plans.regular).toHaveBeenCalledExactlyOnceWith(
      { launch: launch._id, node: "sink_node" },
      { jobId: expect.stringMatching(/^node-/) }
    );
    expect(doubles.plans.rapid).not.toHaveBeenCalled();
  });

  it("retains an explicitly empty inclusive selection", async () => {
    const launch = launchFixture();
    launch.launchRequest.inclusive = { nodes: [] };

    await kick(launch);

    expect(doubles.plans.rapid).not.toHaveBeenCalled();
    expect(doubles.plans.regular).not.toHaveBeenCalled();
  });

  it("stores image input data URIs before propagating their URL", async () => {
    const launch = launchFixture();
    launch.pipeline.inputs.get("text").type = "image";
    launch.pipeline.nodes.get("echo_node").inputs.get("text").type = "image";
    launch.launchRequest.inputs.set(
      "text",
      `data:image/png;base64,${Buffer.from("image bytes").toString("base64")}`
    );
    doubles.artefact.mockResolvedValue("https://example.com/image.png");

    const result = await run(launch);

    expect(doubles.artefact).toHaveBeenCalledExactlyOnceWith(
      Buffer.from("image bytes"),
      "fixed-launch.png"
    );
    expect(result.launchRequest.inputs.get("text")).toBe(
      "https://example.com/image.png"
    );
    expect(
      await liveState.inputs(
        result._id,
        "echo_node",
        result.pipeline.nodes.get("echo_node").inputs
      )
    ).toMatchObject({ text: "https://example.com/image.png" });
  });

  it.each([
    { type: "archive", bytes: ZIP_BYTES, fileName: "fixed-launch.zip" },
    { type: "audio", bytes: Buffer.from("sound"), fileName: "fixed-launch" },
  ] as const)(
    "stores $type input data URIs before propagating their URL (#910)",
    async ({ type, bytes, fileName }) => {
      const launch = launchFixture();
      launch.pipeline.inputs.get("text").type = type;
      launch.pipeline.nodes.get("echo_node").inputs.get("text").type = type;
      launch.launchRequest.inputs.set(
        "text",
        `data:application/octet-stream;base64,${bytes.toString("base64")}`
      );
      doubles.artefact.mockResolvedValue("https://example.com/file");

      const result = await run(launch);

      expect(doubles.artefact).toHaveBeenCalledExactlyOnceWith(bytes, fileName);
      expect(result.launchRequest.inputs.get("text")).toBe(
        "https://example.com/file"
      );
    }
  );

  it.each([
    {
      type: "video",
      value: "https://example.com/assets/0408 (3).mp4",
      normalized: "https://example.com/assets/0408%20(3).mp4",
    },
    {
      type: "image[]",
      value: "https://example.com/a b.png|https://example.com/c.png",
      normalized: "https://example.com/a%20b.png|https://example.com/c.png",
    },
    {
      type: "string",
      value: "https://example.com/a b.png",
      normalized: "https://example.com/a b.png",
    },
  ] as const)(
    "normalizes $type input URLs before propagating them",
    async ({ type, value, normalized }) => {
      const launch = launchFixture();
      launch.pipeline.inputs.get("text").type = type;
      launch.pipeline.nodes.get("echo_node").inputs.get("text").type = type;
      launch.launchRequest.inputs.set("text", value);

      const result = await run(launch);

      expect(
        await liveState.inputs(
          result._id,
          "echo_node",
          result.pipeline.nodes.get("echo_node").inputs
        )
      ).toMatchObject({ text: normalized });
    }
  );

  it("propagates persistence failures without scheduling a launch", async () => {
    const failure = new Error("MongoDB unavailable");
    doubles.insertOne.mockRejectedValue(failure);

    await expect(run(launchFixture())).rejects.toBe(failure);

    expect(doubles.plans.run).not.toHaveBeenCalled();
    expect(doubles.plans.rapid).not.toHaveBeenCalled();
    expect(await liveState.exists("fixed-launch")).toBe(false);
  });

  it("loads a stored launch as real nested models", async () => {
    const source = launchFixture();
    await liveState.create(source, []);

    const launch = await get(source._id);

    expect(launch._id).toBe(source._id);
    expect(launch.pipeline.nodes).toBeInstanceOf(Map);
    expect(launch.launchedAt).toEqual(source.launchedAt);
  });

  it.each([
    { name: "state", read: state },
    { name: "data", read: data },
  ])(
    "gives the $name of a launch with the causes of failed children",
    async ({ read }) => {
      const source = launchFixture();
      await liveState.create(source, []);
      await liveState.nodeFailed(
        source._id,
        "echo_node",
        "Child launch nested_1 (0b854b8638) failed: Execution timeout",
        { outcome: "fatal", child: "0b854b8638", cause: "Execution timeout" },
        null
      );

      const { errors } = await read(source._id);

      expect(errors).toEqual(["Execution timeout"]);
    }
  );

  it("rejects a missing launch", async () => {
    await expect(getPlain("missing-launch")).rejects.toThrow(
      "Launch missing-launch is not found"
    );
  });
});
