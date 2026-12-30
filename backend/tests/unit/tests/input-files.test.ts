import { User } from "models/user";
import sharp from "sharp";
import { DataError } from "types/errors";
import { Primitive } from "types/primitive";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  load: vi.fn(),
  upload: vi.fn(),
  insertOne: vi.fn(),
}));

vi.unmock("app/storage");
vi.mock("app/s3", () => ({ load: doubles.load, upload: doubles.upload }));
vi.mock("app/mongo", () => ({
  default: { assets: { insertOne: doubles.insertOne } },
}));
vi.mock("app/sentry", () => ({ default: { captureException: vi.fn() } }));
vi.mock("consts/s3", () => ({ S3_BASE_URL: "http://Media.test/storage" }));
vi.mock("consts/storage", () => ({
  ARTEFACTS_BUCKET_NAME: "artefacts",
  ASSETS_BUCKET_NAME: "assets",
  OUTPUTS_BUCKET_NAME: "outputs",
  FAILED_BUCKET_NAME: "failed",
}));

const { launchFiles, loadLaunchFile } = await import("app/storage");
const { keepInputFiles } = await import("packages/tests/input-files");

const BASE = "http://Media.test/storage";
const USER = new User({ _id: "owner-user" });
const PNG = await sharp({
  create: { width: 1, height: 1, channels: 3, background: "red" },
})
  .png()
  .toBuffer();
// an ID3 tag followed by an MPEG frame header
const MP3 = Buffer.concat([
  Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]),
  Buffer.from([0xff, 0xfb, 0x90, 0x00]),
  Buffer.alloc(512),
]);

beforeEach(() => {
  let uploads = 0;
  doubles.load.mockResolvedValue(PNG);
  doubles.upload.mockImplementation(
    async () => `${BASE}/assets/copy-${++uploads}.png`
  );
});

function inputsOf(values: Record<string, Primitive>) {
  return new Map(Object.entries(values));
}

function keep(values: Record<string, Primitive>) {
  return keepInputFiles(USER, "project-1", inputsOf(values));
}

describe("the launch files of a text", () => {
  it("names each artefacts and outputs file once", () => {
    const files = launchFiles(
      [
        `${BASE}/outputs/a.png`,
        `${BASE}/artefacts/b.png`,
        `${BASE}/outputs/a.png`,
        `${BASE}/assets/c.png`,
        "https://provider.test/outputs/d.png",
      ].join("|")
    );

    expect(files).toEqual([`${BASE}/outputs/a.png`, `${BASE}/artefacts/b.png`]);
  });
});

describe("loading a launch file", () => {
  it.each([
    { url: `${BASE}/outputs/a.png`, key: "a.png", bucket: "outputs" },
    {
      url: `${BASE}/artefacts/2026/a%20b%23.png`,
      key: "2026/a b#.png",
      bucket: "artefacts",
    },
    {
      url: "http://media.test/storage/outputs/a.png",
      key: "a.png",
      bucket: "outputs",
    },
  ])("reads $url from its bucket", async ({ url, key, bucket }) => {
    const data = await loadLaunchFile(url);

    expect(data).toBe(PNG);
    expect(doubles.load).toHaveBeenCalledExactlyOnceWith(key, bucket);
  });

  it.each([
    "https://provider.test/outputs/a.png",
    `${BASE}/a.png`,
    `${BASE}/outputs/../private/a.png`,
    `${BASE}/outputs/%2E%2E/private/a.png`,
  ])("refuses %s", async (url) => {
    const loading = loadLaunchFile(url);

    await expect(loading).rejects.toBeInstanceOf(DataError);
    expect(doubles.load).not.toHaveBeenCalled();
  });
});

describe("keeping the files of a Test Case's inputs", () => {
  it.each(["outputs", "artefacts"])(
    "replaces a file of the %s bucket with a Project Asset",
    async (bucket) => {
      const kept = await keep({ photo: `${BASE}/${bucket}/a.png` });

      expect(kept).toEqual(inputsOf({ photo: `${BASE}/assets/copy-1.png` }));
      expect(doubles.upload).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/\.png$/),
        expect.any(Buffer),
        "assets"
      );
      expect(doubles.insertOne).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          project: "project-1",
          type: "image",
          format: "png",
          createdBy: expect.objectContaining({ _id: "owner-user" }),
          url: `${BASE}/assets/copy-1.png`,
        })
      );
    }
  );

  it("copies a file named twice once", async () => {
    const url = `${BASE}/outputs/a.png`;

    const kept = await keep({ first: url, list: `${url}|${url}` });

    const copy = `${BASE}/assets/copy-1.png`;
    expect(kept).toEqual(inputsOf({ first: copy, list: `${copy}|${copy}` }));
    expect(doubles.load).toHaveBeenCalledOnce();
    expect(doubles.insertOne).toHaveBeenCalledOnce();
  });

  it("replaces only the launch file in a list", async () => {
    const external = "https://provider.test/b.png";

    const kept = await keep({
      photos: `${BASE}/outputs/a.png|${external}`,
    });

    expect(kept).toEqual(
      inputsOf({ photos: `${BASE}/assets/copy-1.png|${external}` })
    );
  });

  it("replaces a file that json text writes with escaped slashes", async () => {
    const escaped = (url: string) => url.replaceAll("/", "\\/");

    const kept = await keep({
      request: `{"url":"${escaped(`${BASE}/outputs/a.png`)}"}`,
    });

    expect(kept).toEqual(
      inputsOf({
        request: `{"url":"${escaped(`${BASE}/assets/copy-1.png`)}"}`,
      })
    );
  });

  it("leaves the given inputs as they are", async () => {
    const inputs = inputsOf({ photo: `${BASE}/outputs/a.png` });

    await keepInputFiles(USER, "project-1", inputs);

    expect(inputs).toEqual(inputsOf({ photo: `${BASE}/outputs/a.png` }));
  });

  it.each([
    { kind: "an Asset", value: `${BASE}/assets/a.png` },
    { kind: "another host", value: "https://provider.test/outputs/a.png" },
    { kind: "another bucket", value: `${BASE}/uploads/a.png` },
    {
      kind: "a URL inside another",
      value: `https://provider.test/resize?src=${BASE}/outputs/a.png`,
    },
    { kind: "a text", value: "a cat" },
    { kind: "a number", value: 0 },
    { kind: "a boolean", value: false },
  ])("leaves $kind without touching storage", async ({ value }) => {
    const kept = await keep({ value });

    expect(kept).toEqual(inputsOf({ value }));
    expect(doubles.load).not.toHaveBeenCalled();
    expect(doubles.upload).not.toHaveBeenCalled();
    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    {
      kind: "is gone",
      load: async () => {
        throw new Error("File not found");
      },
    },
  ])("names the input of a file that $kind", async ({ load }) => {
    doubles.load.mockImplementation(load);

    const keeping = keep({ photo: `${BASE}/outputs/a.png` });

    await expect(keeping).rejects.toThrow(
      new DataError(
        'The file of input "photo" is no longer stored: upload it again'
      )
    );
    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("stores a zip as an archive, as the Asset pickers filter it", async () => {
    // the local file header of an empty stored entry
    doubles.load.mockResolvedValue(
      Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)])
    );

    await keep({ bundle: `${BASE}/outputs/a.zip` });

    expect(doubles.insertOne).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "archive", format: "zip" })
    );
  });

  // whatever the format: the file is stored as it is, not read as media
  it("keeps an MP3 file", async () => {
    doubles.load.mockResolvedValue(MP3);

    const kept = await keep({ sound: `${BASE}/outputs/a.mp3` });

    expect(kept.get("sound")).toBe(`${BASE}/assets/copy-1.png`);
  });

  // a failed Launch's records point at this bucket, which expires too (ADR 0036)
  it("keeps a file of a failed Launch", async () => {
    const kept = await keep({ photo: `${BASE}/failed/a.png` });

    expect(kept.get("photo")).toBe(`${BASE}/assets/copy-1.png`);
  });
});
