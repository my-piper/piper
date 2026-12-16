import {
  jobDoubles,
  liveState,
  resetJobDoubles,
  runJob,
} from "../../helpers/job-boundaries";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { toInstance } from "utils/transform";
import { NodeOutput } from "models/node";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let launch: ReturnType<typeof launchFixture>;
let outputs: object | null;

beforeAll(async () => {
  // bound as worker.ts binds it
  const { queues } = await import("app/queues");
  const { saveLaunchArtefacts } = await import("jobs/save-launch-artefacts");
  queues.launches.artefacts.save.process(saveLaunchArtefacts);
});

beforeEach(() => {
  resetJobDoubles();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(EXECUTION_TIME);
  launch = launchFixture();
  outputs = { result: '{\n  "enabled": false\n}' };
});

// stores the launch as the test changed it, with the node's outputs, then
// runs the job
async function run(queue: string, payload: object) {
  await liveState.create(launch, []);
  if (outputs) {
    await liveState.nodeCompleted(
      launch,
      "echo_node",
      {
        outputs: outputs as Record<string, string>,
        processed: true,
      },
      null
    );
  }
  return runJob(queue, payload);
}

describe("save launch artefacts job", () => {
  it("records one artefact per produced node output", async () => {
    await run("save_node_artefacts", {
      launch: launch._id,
      node: "echo_node",
      artefacts: "planned",
    });

    expect(
      jobDoubles.mongo.launchArtefacts.findOneAndUpdate
    ).toHaveBeenCalledExactlyOnceWith(
      { _id: "planned_result" },
      {
        $setOnInsert: {
          project: "project-test",
          launch: launch._id,
          node: "echo_node",
          filledAt: EXECUTION_TIME,
          launchedBy: { _id: "user-test" },
          type: "json",
          title: "Result",
          data: { value: { enabled: false } },
          cursor: "fixed-cursor",
        },
      },
      { upsert: true, returnDocument: "after" }
    );
  });

  it("makes the artefact ids for a job planned without them", async () => {
    await run("save_node_artefacts", {
      launch: launch._id,
      node: "echo_node",
    });

    expect(
      jobDoubles.mongo.launchArtefacts.findOneAndUpdate
    ).toHaveBeenCalledWith(
      { _id: "fixed-artefact_result" },
      expect.anything(),
      { upsert: true, returnDocument: "after" }
    );
  });

  it("skips outputs the node did not produce", async () => {
    outputs = {};

    await run("save_node_artefacts", {
      launch: launch._id,
      node: "echo_node",
    });

    expect(
      jobDoubles.mongo.launchArtefacts.findOneAndUpdate
    ).not.toHaveBeenCalled();
  });

  it("skips a null output without reporting it (#909)", async () => {
    const node = launch.pipeline.nodes.get("echo_node");
    node.outputs = new Map([
      ["picture", toInstance({ type: "image", title: "Picture" }, NodeOutput)],
      ...node.outputs,
    ]);
    outputs = { picture: null, result: "[]" };

    await run("save_node_artefacts", {
      launch: launch._id,
      node: "echo_node",
    });

    expect(jobDoubles.download).not.toHaveBeenCalled();
    expect(jobDoubles.captureException).not.toHaveBeenCalled();
    expect(
      jobDoubles.mongo.launchArtefacts.findOneAndUpdate
    ).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      { $setOnInsert: expect.objectContaining({ title: "Result" }) },
      { upsert: true, returnDocument: "after" }
    );
  });

  it("saves an audio output (#910)", async () => {
    const node = launch.pipeline.nodes.get("echo_node");
    node.outputs = new Map([
      ["voice", toInstance({ type: "audio", title: "Voice" }, NodeOutput)],
    ]);
    outputs = { voice: "https://example.com/voice.wav" };
    launch.launchRequest.options = { bucket: "artefacts" };
    jobDoubles.download.mockResolvedValue({
      mimeType: "audio/wav",
      data: Buffer.from("sound"),
    });
    jobDoubles.storage.output.mockResolvedValue("https://s3/outputs/voice.wav");

    await run("save_node_artefacts", {
      launch: launch._id,
      node: "echo_node",
    });

    expect(jobDoubles.captureException).not.toHaveBeenCalled();
    expect(
      jobDoubles.mongo.launchArtefacts.findOneAndUpdate
    ).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        $setOnInsert: expect.objectContaining({
          type: "audio",
          data: { format: "wav", url: "https://s3/outputs/voice.wav" },
        }),
      },
      { upsert: true, returnDocument: "after" }
    );
  });

  it("reports an output that cannot be converted and saves the others", async () => {
    const failure = new Error("download failed");
    const node = launch.pipeline.nodes.get("echo_node");
    node.outputs = new Map([
      ["picture", toInstance({ type: "image", title: "Picture" }, NodeOutput)],
      ...node.outputs,
    ]);
    outputs = { picture: "https://example.com/a.png", result: "[]" };
    jobDoubles.download.mockRejectedValue(failure);

    await run("save_node_artefacts", {
      launch: launch._id,
      node: "echo_node",
    });

    expect(jobDoubles.download).toHaveBeenCalledExactlyOnceWith(
      "https://example.com/a.png"
    );
    expect(jobDoubles.captureException).toHaveBeenCalledExactlyOnceWith(
      failure
    );
    expect(
      jobDoubles.mongo.launchArtefacts.findOneAndUpdate
    ).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        $setOnInsert: expect.objectContaining({
          title: "Result",
          data: { value: [] },
        }),
      },
      { upsert: true, returnDocument: "after" }
    );
  });

  it("does nothing when the node has no stored outputs", async () => {
    outputs = null;

    await run("save_node_artefacts", {
      launch: launch._id,
      node: "echo_node",
    });

    expect(
      jobDoubles.mongo.launchArtefacts.findOneAndUpdate
    ).not.toHaveBeenCalled();
  });

  it("ignores a launch that is no longer in Redis", async () => {
    await run("save_node_artefacts", {
      launch: "missing-launch",
      node: "echo_node",
    });

    expect(
      jobDoubles.mongo.launchArtefacts.findOneAndUpdate
    ).not.toHaveBeenCalled();
  });
});
