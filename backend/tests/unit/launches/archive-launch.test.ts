import { liveState, liveStore, spyOnLiveState } from "../../helpers/live-state";
import { launchFixture } from "../../fixtures/launch";
import { toPlain } from "utils/transform";
import { LaunchFailure } from "models/launch";
import { pipelineHash } from "packages/launches/pipeline-snapshots";
import { BSON } from "mongodb";
import {
  LAUNCH,
  LAUNCH_ARCHIVED_GRACE,
  LAUNCH_INTERRUPT_CAUSE,
  NODE_INPUT,
  NODE_JOB_DUE,
  NODE_PROCESSING_LOCK,
} from "packages/launches/live-state/keys";
import type { InputValue } from "packages/launches/live-state/live-state";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  launches: { updateOne: vi.fn() },
  launchNodes: { bulkWrite: vi.fn() },
  pipelineSnapshots: { updateOne: vi.fn() },
  archive: { plan: vi.fn() },
}));

vi.mock("app/queues", () => ({
  queues: { launches: { archive: doubles.archive } },
}));

vi.mock("app/mongo", () => ({
  default: {
    launches: doubles.launches,
    launchNodes: doubles.launchNodes,
    pipelineSnapshots: doubles.pipelineSnapshots,
  },
}));

const {
  archiveLaunch,
  ARCHIVE_ERROR_LIMIT,
  ARCHIVE_VALUE_LIMIT,
  ARCHIVE_NODE_LIMIT,
} = await import("packages/launches/archive-launch");

const INPUTS: InputValue[] = [
  { node: "echo_node", input: "text", value: "hello" },
];

// the Node documents the archive wrote, by Node
function archivedNodes(): Map<string, Record<string, unknown>> {
  const [operations] = doubles.launchNodes.bulkWrite.mock.calls[0] as [
    { updateOne: { update: [{ $replaceWith: { $literal: object } }] } }[],
  ];
  return new Map(
    operations.map(({ updateOne }) => {
      const node = updateOne.update[0].$replaceWith.$literal as Record<
        string,
        unknown
      >;
      return [node["node"] as string, node];
    })
  );
}

let launch: ReturnType<typeof launchFixture>;

beforeEach(() => {
  liveStore.clear();
  doubles.launches.updateOne.mockReset();
  doubles.launchNodes.bulkWrite.mockReset();
  doubles.pipelineSnapshots.updateOne.mockReset();
  doubles.launches.updateOne.mockResolvedValue({ matchedCount: 1 });
  doubles.pipelineSnapshots.updateOne.mockResolvedValue({ matchedCount: 1 });
  launch = launchFixture();
});

describe("archiving a Launch", () => {
  it("writes one document per Node with its inputs, Child Launches and logs", async () => {
    await liveState.create(launch, INPUTS);
    await liveState.appendLogs(launch._id, "echo_node", [{ message: "hi" }]);
    await liveState.setChildren(launch._id, "echo_node", { a: "child-1" });

    const archived = await archiveLaunch(launch._id);

    expect(archived).toBe("archived");
    const nodes = archivedNodes();
    expect([...nodes.keys()]).toEqual([...launch.pipeline.nodes.keys()]);
    expect(nodes.get("echo_node")).toMatchObject({
      _id: "launch-test:echo_node",
      launch: "launch-test",
      node: "echo_node",
      archivedAt: expect.any(Date),
      inputs: { text: "hello" },
      children: { a: "child-1" },
      logs: { lines: [{ message: "hi" }], dropped: 0 },
    });
  });

  it("leaves out an input equal to its pipeline input's default and names that input (#950)", async () => {
    await liveState.create(launch, [
      { node: "echo_node", input: "text", value: "default text" },
      { node: "echo_node", input: "count", value: 7 },
    ]);

    await archiveLaunch(launch._id);

    expect(archivedNodes().get("echo_node")).toMatchObject({
      inputs: { count: 7 },
      inputDefaults: { text: "text" },
    });
  });

  it("drops inputDefaults with the inputs of a Node too large to store", async () => {
    await liveState.create(launch, [
      { node: "echo_node", input: "text", value: "default text" },
    ]);
    const children = Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [`k${i}`, "x".repeat(1024 * 1024)])
    );
    spyOnLiveState("children").mockResolvedValue(children);

    await archiveLaunch(launch._id);

    const node = archivedNodes().get("echo_node");
    expect(node?.["inputs"]).toMatchObject({ truncated: true });
    expect(node).not.toHaveProperty("inputDefaults");
  });

  it("writes no inputDefaults for a Node whose inputs differ from the defaults", async () => {
    await liveState.create(launch, INPUTS);

    await archiveLaunch(launch._id);

    expect(archivedNodes().get("echo_node")).not.toHaveProperty(
      "inputDefaults"
    );
  });

  it("upserts each Node by its id, so archiving again replaces it", async () => {
    await liveState.create(launch, INPUTS);

    await archiveLaunch(launch._id);

    const [operations] = doubles.launchNodes.bulkWrite.mock.calls[0] as [
      { updateOne: { filter: object; upsert: boolean } }[],
    ];
    expect(operations[0].updateOne).toMatchObject({
      filter: { _id: `launch-test:${[...launch.pipeline.nodes.keys()][0]}` },
      upsert: true,
    });
  });

  it("upserts the pipeline's snapshot by its hash, marked used now", async () => {
    await liveState.create(launch, INPUTS);
    const plain = toPlain(launch.pipeline);

    await archiveLaunch(launch._id);

    expect(doubles.pipelineSnapshots.updateOne.mock.calls).toEqual([
      [
        { _id: pipelineHash(plain) },
        [
          {
            $set: {
              pipeline: { $ifNull: ["$pipeline", { $literal: plain }] },
              usedAt: { $max: ["$usedAt", expect.any(Date)] },
            },
          },
        ],
        { upsert: true },
      ],
    ]);
  });

  it("stores the snapshot before the Launch refers to it", async () => {
    await liveState.create(launch, INPUTS);

    await archiveLaunch(launch._id);

    expect(
      doubles.pipelineSnapshots.updateOne.mock.invocationCallOrder[0]
    ).toBeLessThan(doubles.launches.updateOne.mock.invocationCallOrder[0]);
  });

  it("writes nothing on the Launch when its snapshot can't be stored", async () => {
    await liveState.create(launch, INPUTS);
    doubles.pipelineSnapshots.updateOne.mockRejectedValue(new Error("down"));

    const archiving = archiveLaunch(launch._id);

    await expect(archiving).rejects.toThrow("down");
    expect(doubles.launches.updateOne).not.toHaveBeenCalled();
  });

  it("stores each failure with its Node's title and Error Signature", async () => {
    await liveState.create(launch, INPUTS);
    spyOnLiveState("errorsWithFailures").mockResolvedValue({
      errors: ["boom 42", "lost"],
      failures: [
        new LaunchFailure({
          node: "echo_node",
          message: "boom 42",
          kind: "user",
        }),
        new LaunchFailure({ node: "removed_node", message: "lost" }),
      ],
    });

    await archiveLaunch(launch._id);

    expect(
      doubles.launches.updateOne.mock.calls[0][1][0].$set.failures
    ).toEqual({
      $literal: [
        {
          node: "echo_node",
          message: "boom 42",
          kind: "user",
          signature: "boom <n>",
          nodeTitle: "Echo",
        },
        {
          node: "removed_node",
          message: "lost",
          kind: "app",
          signature: "lost",
        },
      ],
    });
  });

  it("stores the pipeline's hash, errors, failures and outputs on the Launch, never the pipeline or its environment", async () => {
    await liveState.create(launch, INPUTS);

    await archiveLaunch(launch._id);

    expect(doubles.launches.updateOne.mock.calls).toEqual([
      [
        { _id: "launch-test" },
        [
          {
            $set: {
              pipelineHash: pipelineHash(toPlain(launch.pipeline)),
              errors: { $literal: [] },
              failures: { $literal: [] },
            },
          },
        ],
      ],
      // marked complete last, once its Nodes are stored
      [
        { _id: "launch-test" },
        [
          {
            $set: {
              archived: {
                $literal: {
                  at: expect.any(Date),
                  outputs: {},
                  outputData: {},
                },
              },
            },
          },
        ],
      ],
      // then the output data rendered meanwhile
      [
        { _id: "launch-test" },
        [
          {
            $set: {
              archived: {
                $mergeObjects: [
                  "$archived",
                  {
                    outputData: {
                      $mergeObjects: ["$archived.outputData", { $literal: {} }],
                    },
                  },
                ],
              },
            },
          },
        ],
      ],
    ]);
  });

  it("keeps output data rendered while the archive was taken", async () => {
    await liveState.create(launch, INPUTS);
    // a render lands in live state after the first read, before the marker
    doubles.launches.updateOne.mockImplementationOnce(async () => {
      await liveState.setOutputData(launch._id, "result", { value: "late" });
      return { matchedCount: 1 };
    });

    await archiveLaunch(launch._id);

    const last = doubles.launches.updateOne.mock.calls.at(-1)[1][0].$set;
    expect(last.archived.$mergeObjects[1].outputData.$mergeObjects[1]).toEqual({
      $literal: { result: { value: "late" } },
    });
  });

  it("leaves a snapshot unmarked while a retry is due later", async () => {
    await liveState.create(launch, INPUTS);
    await liveState.addJob(launch._id, "echo_node", "job-retry");
    await liveStore.exec([
      {
        op: "set",
        key: NODE_JOB_DUE(launch._id, "echo_node", "job-retry"),
        value: String(Date.now() + 15 * 60_000),
      },
    ]);

    const result = await archiveLaunch(launch._id);

    expect(result).toBe("running");
    expect(doubles.launches.updateOne).toHaveBeenCalledOnce();
    expect(liveStore.ttl(LAUNCH(launch._id))).toBeGreaterThan(
      LAUNCH_ARCHIVED_GRACE
    );
  });

  it("stores the recorded outcome when recording could not", async () => {
    await liveState.create(launch, INPUTS);
    await liveState.markRunRecorded(launch._id, "done");

    await archiveLaunch(launch._id);

    expect(doubles.launches.updateOne.mock.calls[0][1][0].$set).toMatchObject({
      status: { $ifNull: ["$status", "done"] },
    });
  });

  it("stores why the launch was interrupted when recording could not", async () => {
    await liveState.create(launch, INPUTS);
    await liveState.interrupt(launch._id, "caller_ended");
    await liveState.markRunRecorded(launch._id, "interrupted");

    await archiveLaunch(launch._id);

    expect(doubles.launches.updateOne.mock.calls[0][1][0].$set).toMatchObject({
      status: { $ifNull: ["$status", "interrupted"] },
      interruptCause: { $ifNull: ["$interruptCause", "caller_ended"] },
    });
    expect(liveStore.ttl(LAUNCH_INTERRUPT_CAUSE(launch._id))).toBe(
      LAUNCH_ARCHIVED_GRACE
    );
  });

  it.each([
    // a failed Launch is stopped after its error run is recorded
    {
      name: "a launch that ended with another status",
      prepare: async (id: string) => {
        await liveState.markRunRecorded(id, "error");
        await liveState.interrupt(id, "failed");
      },
    },
    {
      name: "a launch interrupted before causes were kept",
      prepare: async (id: string) => {
        await liveState.markRunRecorded(id, "interrupted");
      },
    },
  ])("stores no interrupt cause for $name", async ({ prepare }) => {
    await liveState.create(launch, INPUTS);
    await prepare(launch._id);

    await archiveLaunch(launch._id);

    expect(
      doubles.launches.updateOne.mock.calls[0][1][0].$set
    ).not.toHaveProperty("interruptCause");
  });

  it("drops inputDefaults when the other inputs are replaced by their size (#950)", async () => {
    const count = 10 ** 6;
    await liveState.create(launch, [
      { node: "echo_node", input: "text", value: "default text" },
      { node: "echo_node", input: "count", value: count },
    ]);
    spyOnLiveState("inputs").mockResolvedValue({
      text: "default text",
      count: "x".repeat(ARCHIVE_VALUE_LIMIT) as unknown as number,
    });

    await archiveLaunch(launch._id);

    const node = archivedNodes().get("echo_node");
    expect(node?.["inputs"]).toMatchObject({ truncated: true });
    expect(node).not.toHaveProperty("inputDefaults");
  });

  it("replaces a value over the limit by its size", async () => {
    const text = "x".repeat(ARCHIVE_VALUE_LIMIT);
    await liveState.create(launch, [
      { node: "echo_node", input: "text", value: text },
    ]);

    await archiveLaunch(launch._id);

    expect(archivedNodes().get("echo_node")?.["inputs"]).toEqual({
      truncated: true,
      size: BSON.calculateObjectSize({ value: { text } }),
    });
  });

  it("drops the log lines of a Node too large to store", async () => {
    await liveState.create(launch, INPUTS);
    const line = { message: "x".repeat(1024 * 1024) };
    await liveState.appendLogs(
      launch._id,
      "echo_node",
      Array.from({ length: 16 }, () => line)
    );

    await archiveLaunch(launch._id);

    expect(archivedNodes().get("echo_node")?.["logs"]).toEqual({
      lines: [],
      dropped: 16,
      truncated: true,
    });
  });

  it("replaces every value of a Node still too large without its logs", async () => {
    await liveState.create(launch, INPUTS);
    // Child Launches are not limited one by one: only their total can be
    const children = Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [`k${i}`, "x".repeat(1024 * 1024)])
    );
    spyOnLiveState("children").mockResolvedValue(children);

    await archiveLaunch(launch._id);

    const node = archivedNodes().get("echo_node");
    expect(node?.["children"]).toMatchObject({ truncated: true });
    expect(node?.["inputs"]).toMatchObject({ truncated: true });
    expect(BSON.calculateObjectSize({ value: node })).toBeLessThan(
      ARCHIVE_NODE_LIMIT
    );
  });

  it("keeps the status and progress of a Node too large to store", async () => {
    await liveState.create(launch, INPUTS);
    const children = Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [`k${i}`, "x".repeat(1024 * 1024)])
    );
    const status = { state: "done", finishedAt: 1 };
    const progress = { total: 10, processed: 10 };
    spyOnLiveState("children").mockResolvedValue(children);
    spyOnLiveState("status").mockResolvedValue(status);
    spyOnLiveState("progress").mockResolvedValue(progress);

    await archiveLaunch(launch._id);

    const node = archivedNodes().get("echo_node");
    expect(node?.["status"]).toEqual(status);
    expect(node?.["progress"]).toEqual(progress);
  });

  it("cuts a long error message but keeps the status of a failed Node", async () => {
    await liveState.create(launch, INPUTS);
    const error = "x".repeat(ARCHIVE_ERROR_LIMIT + 1);
    spyOnLiveState("status").mockResolvedValue({ state: "error", error });

    await archiveLaunch(launch._id);

    expect(archivedNodes().get("echo_node")?.["status"]).toEqual({
      state: "error",
      error: `${"x".repeat(ARCHIVE_ERROR_LIMIT)}…`,
    });
  });

  it("keeps the live state only for the grace once archived", async () => {
    await liveState.create(launch, INPUTS);

    await archiveLaunch(launch._id);

    expect(liveStore.ttl(LAUNCH(launch._id))).toBe(LAUNCH_ARCHIVED_GRACE);
    expect(liveStore.ttl(NODE_INPUT(launch._id, "echo_node", "text"))).toBe(
      LAUNCH_ARCHIVED_GRACE
    );
  });

  it("keeps the safety TTL while a Node still runs", async () => {
    await liveState.create(launch, INPUTS);
    await liveStore.exec([
      {
        op: "set",
        key: NODE_PROCESSING_LOCK(launch._id, "echo_node"),
        value: "run-token",
      },
    ]);

    await archiveLaunch(launch._id);

    expect(liveStore.ttl(LAUNCH(launch._id))).toBeGreaterThan(
      LAUNCH_ARCHIVED_GRACE
    );
  });

  it("says a Node still runs while one holds its processing lock", async () => {
    await liveState.create(launch, INPUTS);
    await liveStore.exec([
      {
        op: "set",
        key: NODE_PROCESSING_LOCK(launch._id, "echo_node"),
        value: "run-token",
      },
    ]);

    const archived = await archiveLaunch(launch._id);

    expect(archived).toBe("running");
    expect(doubles.launchNodes.bulkWrite).toHaveBeenCalledOnce();
  });

  it("writes no Nodes for a Launch deleted before it was archived", async () => {
    await liveState.create(launch, INPUTS);
    doubles.launches.updateOne.mockResolvedValue({ matchedCount: 0 });

    const archived = await archiveLaunch(launch._id);

    expect(archived).toBe("gone");
    expect(doubles.launchNodes.bulkWrite).not.toHaveBeenCalled();
  });

  it("writes nothing when the live state is gone", async () => {
    const archived = await archiveLaunch("launch-gone");

    expect(archived).toBe("gone");
    expect(doubles.launchNodes.bulkWrite).not.toHaveBeenCalled();
    expect(doubles.launches.updateOne).not.toHaveBeenCalled();
    expect(doubles.pipelineSnapshots.updateOne).not.toHaveBeenCalled();
  });
});
