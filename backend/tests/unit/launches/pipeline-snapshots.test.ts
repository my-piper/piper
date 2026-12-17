import { pipelineFixture } from "../../fixtures/pipeline";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  pipelineSnapshots: {
    updateOne: vi.fn(),
    findOne: vi.fn(),
    deleteMany: vi.fn(),
  },
}));

vi.mock("app/mongo", () => ({
  default: { pipelineSnapshots: doubles.pipelineSnapshots },
}));

const {
  clearPipelineSnapshots,
  pipelineHash,
  savePipelineSnapshot,
  snapshotPipeline,
} = await import("packages/launches/pipeline-snapshots");

const NOW = new Date("2026-03-10T12:00:00.000Z");

beforeEach(() => {
  for (const mock of Object.values(doubles.pipelineSnapshots)) {
    mock.mockReset();
  }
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

describe("clearing snapshots", () => {
  it("deletes those last used a day before the retention's cutoff", async () => {
    doubles.pipelineSnapshots.deleteMany.mockResolvedValue({ deletedCount: 4 });

    const deleted = await clearPipelineSnapshots(NOW);

    expect(deleted).toBe(4);
    expect(
      doubles.pipelineSnapshots.deleteMany
    ).toHaveBeenCalledExactlyOnceWith({
      usedAt: { $lt: new Date("2026-03-09T12:00:00.000Z") },
    });
  });
});
