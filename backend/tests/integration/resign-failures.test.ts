import { mongo } from "./runtime";
import { errorSignature } from "packages/launches/error-signature";
import { resignFailures } from "packages/launches/resign-failures";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

const DOWNLOAD =
  "can't download https://piper.artworks.ai/storage/artefacts/2026-12-21_d0000f14f3.png - not found";
// the signature migration 000041 stored, with the file name kept
const OLD_SIGNATURE =
  "can't download https://piper.artworks.ai/storage/artefacts/<n>-<n>-<n>_d0000f14f3.png - not found";
const SIGNED =
  "can't download piper.artworks.ai/storage/artefacts/… - not found";

type Stored = { failures: { signature?: string; message: string }[] };

let run: string;

beforeEach(async () => {
  run = `resign-${randomUUID()}`;
  await mongo.launches.deleteMany({});
});

async function store(...launches: object[]) {
  await mongo.launches.insertMany(launches as { _id: string }[]);
}

async function failuresOf(_id: string) {
  const stored = (await mongo.launches.findOne({ _id })) as unknown as Stored;
  return stored.failures.map(({ signature }) => signature);
}

describe("re-signing the stored Launch failures", () => {
  it("writes only the signatures errorSignature gives differently today", async () => {
    await store(
      {
        _id: `${run}-old`,
        status: "error",
        failures: [
          { node: "nsfw", message: DOWNLOAD, signature: OLD_SIGNATURE },
          {
            node: "b",
            message: "Timeout after 30s",
            signature: "Timeout after <n>s",
          },
        ],
      },
      {
        _id: `${run}-current`,
        status: "error",
        failures: [{ node: "a", message: "boom", signature: "boom" }],
      },
      {
        _id: `${run}-cause`,
        status: "error",
        failures: [
          {
            node: "d",
            message: "Child launch d (a1b2c3d4e5) failed: x",
            cause: DOWNLOAD,
          },
        ],
      },
      { _id: `${run}-none`, status: "done" }
    );

    const result = await resignFailures();

    expect(result).toEqual({ checked: 3, changed: 2 });
    expect(await failuresOf(`${run}-old`)).toEqual([
      SIGNED,
      "Timeout after <n>s",
    ]);
    expect(await failuresOf(`${run}-current`)).toEqual(["boom"]);
    expect(await failuresOf(`${run}-cause`)).toEqual([SIGNED]);
    expect(errorSignature(DOWNLOAD)).toBe(SIGNED);
  });

  it("changes nothing when run again", async () => {
    await store({
      _id: `${run}-old`,
      status: "error",
      failures: [{ node: "nsfw", message: DOWNLOAD, signature: OLD_SIGNATURE }],
    });
    await resignFailures();

    const result = await resignFailures();

    expect(result).toEqual({ checked: 1, changed: 0 });
  });

  it("writes nothing on a dry run", async () => {
    await store({
      _id: `${run}-old`,
      status: "error",
      failures: [{ node: "nsfw", message: DOWNLOAD, signature: OLD_SIGNATURE }],
    });

    const result = await resignFailures({ dryRun: true });

    expect(result).toEqual({ checked: 1, changed: 1 });
    expect(await failuresOf(`${run}-old`)).toEqual([OLD_SIGNATURE]);
  });
});
