import { normalizeUrl, objectUrl, pathUnder } from "utils/url";
import { describe, expect, it } from "vitest";

describe("object URLs", () => {
  it.each([
    { key: "image.png", url: "https://s3.test/assets/image.png" },
    { key: "0408 (3).mp4", url: "https://s3.test/assets/0408%20(3).mp4" },
    {
      key: "folder/a b#c?.png",
      url: "https://s3.test/assets/folder/a%20b%23c%3F.png",
    },
    { key: "/leading.png", url: "https://s3.test/assets/leading.png" },
  ])("encodes key $key", ({ key, url }) => {
    const result = objectUrl("https://s3.test", "assets", key);

    expect(result).toBe(url);
  });
});

describe("URL normalization", () => {
  it.each([
    {
      value: "https://s3.test/assets/0408 (3).mp4",
      normalized: "https://s3.test/assets/0408%20(3).mp4",
    },
    {
      value: "https://s3.test/assets/0408%20(3).mp4",
      normalized: "https://s3.test/assets/0408%20(3).mp4",
    },
    {
      value: "https://s3.test/a.png?x=1 2",
      normalized: "https://s3.test/a.png?x=1%202",
    },
    { value: "not a url", normalized: "not a url" },
    {
      value: "data:image/png;base64,AA==",
      normalized: "data:image/png;base64,AA==",
    },
  ])("normalizes $value", ({ value, normalized }) => {
    const result = normalizeUrl(value);

    expect(result).toBe(normalized);
  });
});

describe("the path of a URL under a base", () => {
  const base = "https://XYZ.storage.test:443";

  it.each([
    { url: "https://XYZ.storage.test:443/outputs/a b.png", path: "outputs/a b.png" },
    { url: "https://xyz.storage.test/outputs/a%20b.png", path: "outputs/a%20b.png" },
    { url: "https://other.test/outputs/a.png", path: null },
    { url: "https://xyz.storage.test.evil/outputs/a.png", path: null },
  ])("$url has path $path", ({ url, path }) => {
    const result = pathUnder(url, base);

    expect(result).toBe(path);
  });
});
