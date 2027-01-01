import { pipelineFixture } from "../../fixtures/pipeline";
import { createHash } from "node:crypto";
import { pipelineHash } from "packages/launches/history/pipeline-hash";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  pipelineSnapshots: {
    dbName: "piper",
    collectionName: "pipelineSnapshots",
    updateOne: vi.fn(),
    findOne: vi.fn(),
    listIndexes: vi.fn(),
  },
  db: vi.fn(),
  command: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: { pipelineSnapshots: doubles.pipelineSnapshots },
  mongo: { db: doubles.db },
}));
vi.mock("utils/logger", () => ({ createLogger: () => doubles.logger }));

const { savePipelineSnapshot, snapshotPipeline, syncSnapshotRetention } =
  await import("packages/launches/history/pipeline-snapshots");

const NOW = new Date("2026-03-10T12:00:00.000Z");

beforeEach(() => {
  doubles.pipelineSnapshots.updateOne.mockReset();
  doubles.pipelineSnapshots.findOne.mockReset();
  doubles.pipelineSnapshots.listIndexes.mockReset();
  doubles.command.mockReset();
  doubles.db.mockReset().mockReturnValue({ command: doubles.command });
  doubles.logger.warn.mockReset();
});

// the indexes listIndexes answers, or the error it fails with
function indexes(answer: object[] | Error) {
  doubles.pipelineSnapshots.listIndexes.mockReturnValue({
    toArray: () =>
      answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer),
  });
}

const ID_INDEX = { v: 2, key: { _id: 1 }, name: "_id_" };
const ttlIndex = (expireAfterSeconds: number) => ({
  v: 2,
  key: { usedAt: 1 },
  name: "used_at",
  expireAfterSeconds,
});

describe("a pipeline's hash", () => {
  it("is the SHA-256 of its JSON with sorted keys", () => {
    const plain = {
      name: "p",
      nodes: { b: { title: "B" }, a: { title: "A" } },
    };

    const hash = pipelineHash(plain);

    expect(hash).toBe(
      createHash("sha256")
        .update('{"name":"p","nodes":{"a":{"title":"A"},"b":{"title":"B"}}}')
        .digest("hex")
    );
  });

  it("does not depend on the order of the keys", () => {
    const first = {
      inputs: { x: 1 },
      nodes: { a: { title: "A", script: "s" } },
    };
    const second = {
      nodes: { a: { script: "s", title: "A" } },
      inputs: { x: 1 },
    };

    const hashes = [pipelineHash(first), pipelineHash(second)];

    expect(hashes[0]).toBe(hashes[1]);
  });

  it("changes with the content", () => {
    const plain = pipelineFixture();
    const changed = { ...plain, name: `${plain.name} changed` };

    const hashes = [pipelineHash(plain), pipelineHash(changed)];

    expect(hashes[0]).not.toBe(hashes[1]);
  });
});

describe("saving a snapshot", () => {
  it("upserts it by its hash, keeps a stored pipeline and moves usedAt only forward", async () => {
    const plain = pipelineFixture();

    const hash = await savePipelineSnapshot(plain, NOW);

    expect(hash).toBe(pipelineHash(plain));
    expect(doubles.pipelineSnapshots.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: hash },
      [
        {
          $set: {
            pipeline: { $ifNull: ["$pipeline", { $literal: plain }] },
            usedAt: { $max: ["$usedAt", NOW] },
          },
        },
      ],
      { upsert: true }
    );
  });
});

describe("reading a snapshot", () => {
  it("answers the whole pipeline", async () => {
    doubles.pipelineSnapshots.findOne.mockResolvedValue({
      _id: "hash",
      pipeline: { name: "p" },
    });

    const pipeline = await snapshotPipeline("hash");

    expect(pipeline).toEqual({ name: "p" });
    expect(doubles.pipelineSnapshots.findOne).toHaveBeenCalledWith(
      { _id: "hash" },
      { projection: { pipeline: 1 } }
    );
  });

  it("reads only the fields asked for", async () => {
    doubles.pipelineSnapshots.findOne.mockResolvedValue({
      _id: "hash",
      pipeline: { outputs: {} },
    });

    await snapshotPipeline("hash", ["outputs"]);

    expect(doubles.pipelineSnapshots.findOne).toHaveBeenCalledWith(
      { _id: "hash" },
      { projection: { "pipeline.outputs": 1 } }
    );
  });

  it("answers null for a missing snapshot", async () => {
    doubles.pipelineSnapshots.findOne.mockResolvedValue(null);

    const pipeline = await snapshotPipeline("missing");

    expect(pipeline).toBeNull();
  });
});

describe("syncing the snapshots' TTL with the retention", () => {
  it("changes the TTL index to a day past keepDays when it differs", async () => {
    indexes([ID_INDEX, ttlIndex(691_200)]);

    const set = await syncSnapshotRetention(30);

    expect(set).toBe(31 * 86_400);
    expect(doubles.db).toHaveBeenCalledExactlyOnceWith("piper");
    expect(doubles.command).toHaveBeenCalledExactlyOnceWith({
      collMod: "pipelineSnapshots",
      index: { keyPattern: { usedAt: 1 }, expireAfterSeconds: 31 * 86_400 },
    });
  });

  it("leaves a TTL that already matches", async () => {
    indexes([ID_INDEX, ttlIndex(8 * 86_400)]);

    const set = await syncSnapshotRetention(7);

    expect(set).toBeNull();
    expect(doubles.command).not.toHaveBeenCalled();
    expect(doubles.logger.warn).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "only the plain usedAt index",
      answer: [ID_INDEX, { v: 2, key: { usedAt: 1 }, name: "used_at" }],
    },
    {
      name: "no collection yet",
      answer: Object.assign(new Error("ns does not exist"), { code: 26 }),
    },
  ])("warns and changes nothing with $name", async ({ answer }) => {
    indexes(answer);

    const set = await syncSnapshotRetention(7);

    expect(set).toBeNull();
    expect(doubles.command).not.toHaveBeenCalled();
    expect(doubles.logger.warn).toHaveBeenCalledOnce();
  });

  it("fails on another listIndexes error", async () => {
    indexes(new Error("connection lost"));

    const syncing = syncSnapshotRetention(7);

    await expect(syncing).rejects.toThrow("connection lost");
  });
});
