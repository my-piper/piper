import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({ copy: vi.fn() }));

vi.unmock("app/storage");
vi.mock("app/s3", () => ({ copy: doubles.copy }));
vi.mock("consts/s3", () => ({ S3_BASE_URL: "http://Media.test/storage" }));
vi.mock("consts/storage", () => ({
  ARTEFACTS_BUCKET_NAME: "artefacts",
  ASSETS_BUCKET_NAME: "assets",
  OUTPUTS_BUCKET_NAME: "outputs",
  FAILED_BUCKET_NAME: "failed",
}));

const { bucket, keepFailed, replaceLaunchFiles } = await import("app/storage");

const BASE = "http://Media.test/storage";

beforeEach(() => {
  doubles.copy.mockResolvedValue(true);
});

describe("finding a Launch's files in a text", () => {
  it.each([
    ["alone", `${BASE}/outputs/a.png`, "<outputs/a.png>"],
    [
      "in a list",
      `${BASE}/outputs/a.png|${BASE}/artefacts/b.png`,
      "<outputs/a.png>|<artefacts/b.png>",
    ],
    ["in JSON", `{"u":"${BASE}/outputs/a.png"}`, `{"u":"<outputs/a.png>"}`],
    [
      "in a sentence",
      `Saved (${BASE}/outputs/a.png).`,
      "Saved (<outputs/a.png>).",
    ],
    ["with a query", `${BASE}/outputs/a.png?x=1`, "<outputs/a.png>?x=1"],
    ["escaped", `${BASE}/outputs/a%20b.png`, "<outputs/a%20b.png>"],
    [
      "with a normalized base",
      "http://media.test/storage/outputs/a.png",
      "<outputs/a.png>",
    ],
  ])("finds one %s", (_, text, expected) => {
    const replaced = replaceLaunchFiles(
      text,
      (url) => `<${url.split("/storage/")[1]}>`
    );

    expect(replaced).toBe(expected);
  });

  it.each([
    `${BASE}/assets/a.png`,
    `${BASE}/failed/a.png`,
    "https://provider.test/outputs/a.png",
    `https://provider.test/resize?src=${BASE}/outputs/a.png&sig=1`,
    `https://provider.test/proxy/${BASE}/outputs/a.png`,
  ])("leaves %s", (text) => {
    const replaced = replaceLaunchFiles(text, () => "replaced");

    expect(replaced).toBe(text);
  });
});

describe("keeping a file of a failed Launch", () => {
  it("copies it under the same key and answers the copy's URL", async () => {
    const url = await keepFailed(`${BASE}/outputs/a%20b.png`);

    expect(url).toBe(`${BASE}/failed/a%20b.png`);
    expect(doubles.copy).toHaveBeenCalledWith(
      "a b.png",
      "a b.png",
      "outputs",
      "failed"
    );
  });

  it("answers null for a file that is gone", async () => {
    doubles.copy.mockResolvedValue(false);

    const url = await keepFailed(`${BASE}/outputs/a.png`);

    expect(url).toBeNull();
  });
});

describe("naming a file's bucket", () => {
  it("tells a kept file from a foreign one", () => {
    const named = [
      bucket(`${BASE}/failed/a.png`),
      bucket("https://provider.test/failed/a.png"),
    ];

    expect(named).toEqual(["failed", null]);
  });
});
