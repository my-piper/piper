import { mongo } from "./runtime";
import { S3_BASE_URL } from "consts/s3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ copy: vi.fn() }));

vi.mock("app/s3", () => ({ copy: doubles.copy }));
vi.mock("app/storage", async (original) => await original());
vi.mock("consts/storage", () => ({
  ARTEFACTS_BUCKET_NAME: "artefacts",
  ASSETS_BUCKET_NAME: "assets",
  OUTPUTS_BUCKET_NAME: "outputs",
  FAILED_BUCKET_NAME: "failed",
}));

const { keepLaunchFiles } = await import("packages/launches/keep-files");

const file = (bucket: string, name: string) =>
  `${S3_BASE_URL}/${bucket}/${name}`;

const LAUNCH = "failed-launch";
const NODE = `${LAUNCH}:draw`;

// an archived Launch: an uploaded input, a Node with a file by default, one
// asset, one provider file, and user data MongoDB would parse outside $literal
async function store() {
  await mongo.pipelineSnapshots.insertOne({
    _id: "snapshot",
    usedAt: new Date(),
    pipeline: {
      inputs: {
        style: {
          type: "image",
          default: file("artefacts", "style.png"),
          flows: { f: { to: "draw", input: "style" } },
        },
      },
      nodes: {
        draw: {
          _id: "draw",
          inputs: { style: { type: "image" }, photo: { type: "image" } },
        },
      },
    },
  } as never);
  await mongo.launches.insertOne({
    _id: LAUNCH,
    status: "error",
    pipelineHash: "snapshot",
    errors: [`Can't read ${file("artefacts", "photo.png")}`],
    launchRequest: { inputs: { photo: file("artefacts", "photo.png") } },
    outputs: { "a.b": { data: { url: file("outputs", "out.png") } } },
    archived: {
      at: new Date(),
      outputs: {
        list: `${file("outputs", "1.png")}|${file("outputs", "2.png")}`,
      },
      outputData: { price: { value: "$100" } },
    },
  } as never);
  await mongo.launchNodes.insertOne({
    _id: NODE,
    launch: LAUNCH,
    node: "draw",
    archivedAt: new Date(),
    inputs: { photo: file("artefacts", "photo.png") },
    inputDefaults: { style: "style" },
    outputs: {
      json: JSON.stringify({ image: file("artefacts", "json.png") }),
      asset: file("assets", "asset.png"),
      external: "https://provider.test/x.png",
    },
    logs: { lines: [], dropped: 0 },
  } as never);
  await mongo.launchArtefacts.insertOne({
    _id: "artefact",
    launch: LAUNCH,
    data: { url: file("outputs", "out.png") },
  } as never);
}

const stored = async () => ({
  launch: await mongo.launches.findOne({ _id: LAUNCH }),
  node: await mongo.launchNodes.findOne({ _id: NODE }),
  artefact: await mongo.launchArtefacts.findOne({ _id: "artefact" }),
});

beforeEach(async () => {
  doubles.copy.mockReset().mockResolvedValue(true);
  await Promise.all([
    mongo.launches.deleteMany({ _id: LAUNCH }),
    mongo.launchNodes.deleteMany({ launch: LAUNCH }),
    mongo.launchArtefacts.deleteMany({ launch: LAUNCH }),
    mongo.pipelineSnapshots.deleteMany({ _id: "snapshot" }),
  ]);
  await store();
});

// ADR 0036
describe("keeping the files of a failed Launch", () => {
  it("copies each file once and points every record at the copies", async () => {
    const result = await keepLaunchFiles(LAUNCH);

    const { launch, node, artefact } = await stored();
    expect(result).toEqual({ kept: 6, gone: 0 });
    expect(doubles.copy).toHaveBeenCalledTimes(6);
    expect(launch).toMatchObject({
      errors: [`Can't read ${file("artefacts", "photo.png")}`],
      launchRequest: { inputs: { photo: file("failed", "photo.png") } },
      outputs: { "a.b": { data: { url: file("failed", "out.png") } } },
      archived: {
        at: expect.any(Date),
        outputs: {
          list: `${file("failed", "1.png")}|${file("failed", "2.png")}`,
        },
        outputData: { price: { value: "$100" } },
      },
    });
    expect(node).toMatchObject({
      inputs: {
        photo: file("failed", "photo.png"),
        style: file("failed", "style.png"),
      },
      outputs: {
        json: JSON.stringify({ image: file("failed", "json.png") }),
        asset: file("assets", "asset.png"),
        external: "https://provider.test/x.png",
      },
    });
    expect(node["inputDefaults"]).toEqual({});
    expect(artefact).toMatchObject({
      data: { url: file("failed", "out.png") },
    });
  });

  it("leaves the shared pipeline snapshot as it is", async () => {
    await keepLaunchFiles(LAUNCH);

    const snapshot = await mongo.pipelineSnapshots.findOne({ _id: "snapshot" });
    expect(snapshot).toMatchObject({
      pipeline: {
        inputs: { style: { default: file("artefacts", "style.png") } },
      },
    });
  });

  it("keeps the URL of a file that is gone", async () => {
    doubles.copy.mockImplementation(async (key: string) => key !== "photo.png");

    const result = await keepLaunchFiles(LAUNCH);

    const { node } = await stored();
    expect(result).toEqual({ kept: 5, gone: 1 });
    expect(node).toMatchObject({
      inputs: {
        photo: file("artefacts", "photo.png"),
        style: file("failed", "style.png"),
      },
    });
  });

  it("does nothing more when it runs again", async () => {
    await keepLaunchFiles(LAUNCH);
    const before = await stored();
    doubles.copy.mockClear();

    const again = await keepLaunchFiles(LAUNCH);

    expect(again).toEqual({ kept: 0, gone: 0 });
    expect(doubles.copy).not.toHaveBeenCalled();
    expect(await stored()).toEqual(before);
  });

  it("keeps an output stored while the files are copied", async () => {
    doubles.copy.mockImplementationOnce(async () => {
      await mongo.launches.updateOne(
        { _id: LAUNCH },
        { $set: { "outputs.late": { data: { value: "late" } } } }
      );
      return true;
    });

    await keepLaunchFiles(LAUNCH);

    const { launch } = await stored();
    expect(launch).toMatchObject({
      outputs: {
        "a.b": { data: { url: file("failed", "out.png") } },
        late: { data: { value: "late" } },
      },
    });
  });

  it("relinks the other files when one can't be copied, then fails to run again", async () => {
    doubles.copy.mockImplementation(async (key: string) => {
      if (key === "photo.png") {
        throw new Error("Can't copy file");
      }
      return true;
    });

    const keeping = keepLaunchFiles(LAUNCH);

    await expect(keeping).rejects.toThrow("Can't copy file");
    const { launch } = await stored();
    expect(launch).toMatchObject({
      launchRequest: { inputs: { photo: file("artefacts", "photo.png") } },
      outputs: { "a.b": { data: { url: file("failed", "out.png") } } },
    });
  });

  it("relinks outputs with numeric ids stored in any order", async () => {
    for (const id of ["2", "1"]) {
      await mongo.launches.updateOne({ _id: LAUNCH }, [
        {
          $set: {
            outputs: {
              $mergeObjects: [
                "$outputs",
                { $literal: { [id]: { url: file("outputs", `${id}.png`) } } },
              ],
            },
          },
        },
      ]);
    }

    await keepLaunchFiles(LAUNCH);

    const { launch } = await stored();
    expect(launch).toMatchObject({
      outputs: {
        1: { url: file("failed", "1.png") },
        2: { url: file("failed", "2.png") },
      },
    });
  });

  it("answers nothing kept for a deleted Launch", async () => {
    await mongo.launches.deleteOne({ _id: LAUNCH });

    const result = await keepLaunchFiles(LAUNCH);

    expect(result).toEqual({ kept: 0, gone: 0 });
    expect(doubles.copy).not.toHaveBeenCalled();
  });
});
