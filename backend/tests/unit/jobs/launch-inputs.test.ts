import {
  jobDoubles,
  liveState,
  resetJobDoubles,
  runJob,
} from "../../helpers/job-boundaries";
import { launchFixture } from "../../fixtures/launch";
import { toInstance } from "utils/transform";
import { PipelineInput } from "models/pipeline";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

// an empty zip: its end-of-central-directory record alone
const ZIP_BYTES = Buffer.concat([Buffer.from("PK\x05\x06"), Buffer.alloc(18)]);

let launch: ReturnType<typeof launchFixture>;

beforeAll(async () => {
  // bound as worker.ts binds it
  const { queues } = await import("app/queues");
  const { setLaunchInputs } = await import("jobs/set-launch-inputs");
  queues.launches.inputs.set.process(setLaunchInputs);
});

beforeEach(() => {
  resetJobDoubles();
  launch = launchFixture();
});

// stores the launch as the test changed it, then runs the job
async function run(queue: string, payload: object) {
  await liveState.create(launch, []);
  return runJob(queue, payload);
}

function storedInputs() {
  const [[filter, update]] = jobDoubles.mongo.launches.updateOne.mock.calls;
  return { filter, inputs: update.$set.inputs };
}

describe("set launch inputs job", () => {
  it("stores typed request inputs on the launch and notifies the launcher", async () => {
    launch.launchRequest.inputs = new Map<string, boolean | number | string>([
      ["enabled", true],
      ["count", 7],
      ["text", "hello"],
    ]);

    await run("set_launch_inputs", { launch: launch._id });

    expect(storedInputs()).toEqual({
      filter: { _id: launch._id },
      inputs: {
        enabled: { type: "boolean", data: { value: true } },
        count: { type: "integer", data: { value: 7 } },
        text: { type: "string", data: { value: "hello" } },
      },
    });
    expect(jobDoubles.notify).toHaveBeenCalledExactlyOnceWith(
      "user:user-test",
      "set_inputs",
      expect.objectContaining({ launch: launch._id })
    );
  });

  it("stores an input missing from the request as a reference to its pipeline default, and notifies it so (#950)", async () => {
    launch.launchRequest.inputs = new Map();

    await run("set_launch_inputs", { launch: launch._id });

    expect(storedInputs().inputs).toEqual({
      enabled: { type: "boolean", fromDefault: true },
      count: { type: "integer", fromDefault: true },
      text: { type: "string", fromDefault: true },
    });
    const [, , event] = jobDoubles.notify.mock.calls[0];
    expect([...event.inputs.keys()]).toEqual(["enabled", "count", "text"]);
    expect(event.inputs.get("text")).toMatchObject({
      type: "string",
      fromDefault: true,
    });
    expect(event.inputs.get("text").data).toBeUndefined();
  });

  it("stores a file default with its data, as it is copied for the Launch (#950)", async () => {
    launch.pipeline.inputs = new Map([
      [
        "voice",
        toInstance(
          {
            type: "audio",
            title: "Voice",
            default: "https://example.com/voice.mp3",
          },
          PipelineInput
        ),
      ],
    ]);
    launch.launchRequest.inputs = new Map();
    launch.launchRequest.options = { bucket: "artefacts" };
    jobDoubles.download.mockResolvedValue({
      mimeType: "audio/mpeg",
      data: Buffer.from("sound"),
    });
    jobDoubles.storage.output.mockImplementation(
      async (_data: Buffer, fileName: string) =>
        `https://s3/outputs/${fileName}`
    );

    await run("set_launch_inputs", { launch: launch._id });

    expect(storedInputs().inputs).toEqual({
      voice: {
        title: "Voice",
        type: "audio",
        data: {
          format: "mp3",
          url: `https://s3/outputs/${launch._id}_inputs_voice.mp3`,
        },
      },
    });
    const [, , event] = jobDoubles.notify.mock.calls[0];
    expect([...event.inputs.keys()]).toEqual(["voice"]);
  });

  it("keeps falsy request inputs instead of their defaults", async () => {
    await run("set_launch_inputs", { launch: launch._id });

    expect(storedInputs().inputs).toEqual({
      enabled: { type: "boolean", data: { value: false } },
      count: { type: "integer", data: { value: 0 } },
      text: { type: "string", data: { value: "" } },
    });
  });

  it("stores nothing for a null request input, not its default (#909)", async () => {
    launch.pipeline.inputs.set(
      "picture",
      toInstance({ type: "image", title: "Picture" }, PipelineInput)
    );
    launch.launchRequest.inputs = new Map<string, boolean | number | string>([
      ["enabled", true],
      ["count", 7],
      ["text", null],
      ["picture", null],
    ]);

    await run("set_launch_inputs", { launch: launch._id });

    expect(storedInputs().inputs).toEqual({
      enabled: { type: "boolean", data: { value: true } },
      count: { type: "integer", data: { value: 7 } },
    });
    expect(jobDoubles.download).not.toHaveBeenCalled();
  });

  it("copies audio and archive request inputs to the outputs bucket (#910)", async () => {
    launch.pipeline.inputs = new Map([
      ["voice", toInstance({ type: "audio", title: "Voice" }, PipelineInput)],
      [
        "bundle",
        toInstance({ type: "archive", title: "Bundle" }, PipelineInput),
      ],
    ]);
    launch.launchRequest.inputs = new Map([
      ["voice", "https://example.com/voice.MP3?v=1"],
      ["bundle", "https://example.com/bundle"],
    ]);
    launch.launchRequest.options = { bucket: "artefacts" };
    jobDoubles.download.mockImplementation(async (url: string) => ({
      mimeType: "application/octet-stream",
      data: url.includes("voice") ? Buffer.from("sound") : ZIP_BYTES,
    }));
    jobDoubles.storage.output.mockImplementation(
      async (_data: Buffer, fileName: string) =>
        `https://s3/outputs/${fileName}`
    );

    await run("set_launch_inputs", { launch: launch._id });

    expect(storedInputs().inputs).toEqual({
      voice: {
        title: "Voice",
        type: "audio",
        data: {
          format: "mp3",
          url: `https://s3/outputs/${launch._id}_inputs_voice.mp3`,
        },
      },
      bundle: {
        title: "Bundle",
        type: "archive",
        data: {
          format: "zip",
          url: `https://s3/outputs/${launch._id}_inputs_bundle.zip`,
        },
      },
    });
  });

  it("keeps an audio input already in the bucket and leaves an unknown format unset (#910)", async () => {
    launch.pipeline.inputs = new Map([
      ["voice", toInstance({ type: "audio", title: "Voice" }, PipelineInput)],
    ]);
    launch.launchRequest.inputs = new Map([
      ["voice", "https://s3/outputs/voice"],
    ]);
    launch.launchRequest.options = { bucket: "outputs" };
    jobDoubles.download.mockResolvedValue({
      mimeType: "application/octet-stream",
      data: Buffer.from("sound"),
    });
    jobDoubles.storage.bucket.mockReturnValue("outputs");

    await run("set_launch_inputs", { launch: launch._id });

    expect(storedInputs().inputs).toEqual({
      voice: {
        title: "Voice",
        type: "audio",
        data: { url: "https://s3/outputs/voice" },
      },
    });
    expect(jobDoubles.storage.output).not.toHaveBeenCalled();
  });

  it("skips notification for a launch without a launcher", async () => {
    launch.launchedBy = undefined;

    await run("set_launch_inputs", { launch: launch._id });

    expect(jobDoubles.mongo.launches.updateOne).toHaveBeenCalledOnce();
    expect(jobDoubles.notify).not.toHaveBeenCalled();
  });

  it("ignores a launch that is no longer in Redis", async () => {
    await runJob("set_launch_inputs", { launch: "missing-launch" });

    expect(jobDoubles.mongo.launches.updateOne).not.toHaveBeenCalled();
    expect(jobDoubles.notify).not.toHaveBeenCalled();
  });
});
