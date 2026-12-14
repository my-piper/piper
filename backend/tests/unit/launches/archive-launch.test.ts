import { liveState, liveStore } from "../../helpers/live-state";
import { launchFixture } from "../../fixtures/launch";
import { toPlain } from "utils/transform";
import type { InputValue } from "packages/launches/live-state/live-state";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  launches: { updateOne: vi.fn() },
  launchNodes: { bulkWrite: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: {
    launches: doubles.launches,
    launchNodes: doubles.launchNodes,
  },
}));

const { archiveLaunch, ARCHIVE_VALUE_LIMIT } = await import(
  "packages/launches/archive-launch"
);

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
  doubles.launches.updateOne.mockResolvedValue({ matchedCount: 1 });
  launch = launchFixture();
});

describe("archiving a Launch", () => {
  it("writes one document per Node with its inputs, Child Launches and logs", async () => {
    await liveState.create(launch, INPUTS);
    await liveState.appendLogs(launch._id, "echo_node", [{ message: "hi" }]);
    await liveState.setChildren(launch._id, "echo_node", { a: "child-1" });

    const archived = await archiveLaunch(launch._id);

    expect(archived).toBe(true);
    const nodes = archivedNodes();
    expect([...nodes.keys()]).toEqual([...launch.pipeline.nodes.keys()]);
    expect(nodes.get("echo_node")).toMatchObject({
      _id: "launch-test:echo_node",
      launch: "launch-test",
      node: "echo_node",
      inputs: { text: "hello" },
      children: { a: "child-1" },
      logs: { lines: [{ message: "hi" }], dropped: 0 },
    });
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

  it("stores the pipeline, errors and failures on the Launch, never its environment", async () => {
    await liveState.create(launch, INPUTS);

    await archiveLaunch(launch._id);

    expect(doubles.launches.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "launch-test" },
      [
        {
          $set: {
            pipeline: { $literal: toPlain(launch.pipeline) },
            errors: { $literal: [] },
            failures: { $literal: [] },
          },
        },
      ]
    );
  });

  it("replaces a value over the limit by its size", async () => {
    const text = "x".repeat(ARCHIVE_VALUE_LIMIT);
    await liveState.create(launch, [
      { node: "echo_node", input: "text", value: text },
    ]);

    await archiveLaunch(launch._id);

    expect(archivedNodes().get("echo_node")?.["inputs"]).toEqual({
      truncated: true,
      size: ARCHIVE_VALUE_LIMIT + '{"text":""}'.length,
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

  it("writes no Nodes for a Launch deleted before it was archived", async () => {
    await liveState.create(launch, INPUTS);
    doubles.launches.updateOne.mockResolvedValue({ matchedCount: 0 });

    const archived = await archiveLaunch(launch._id);

    expect(archived).toBe(false);
    expect(doubles.launchNodes.bulkWrite).not.toHaveBeenCalled();
  });

  it("writes nothing when the live state is gone", async () => {
    const archived = await archiveLaunch("launch-gone");

    expect(archived).toBe(false);
    expect(doubles.launchNodes.bulkWrite).not.toHaveBeenCalled();
    expect(doubles.launches.updateOne).not.toHaveBeenCalled();
  });
});
