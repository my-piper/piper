import { history } from "../../helpers/launch-history";
import { liveState, liveStore, spyOnLiveState } from "../../helpers/live-state";
import { launchFixture } from "../../fixtures/launch";
import { toPlain } from "utils/transform";
import { LaunchFailure } from "models/launch";
import { pipelineHash } from "packages/launches/history/pipeline-hash";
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
  archive: { plan: vi.fn() },
}));

vi.mock("app/queues", () => ({
  queues: { launches: { archive: doubles.archive } },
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

const archivedNode = (node = "echo_node") => history.readNode(launch._id, node);

const storedLaunch = () => history.read<Record<string, unknown>>(launch._id);

let launch: ReturnType<typeof launchFixture>;

beforeEach(() => {
  liveStore.clear();
  launch = launchFixture();
  history.clear();
  history.seed({ _id: launch._id, launchedAt: launch.launchedAt });
});

describe("archiving a Launch", () => {
  it("writes one document per Node with its inputs, Child Launches and logs", async () => {
    await liveState.create(launch, INPUTS);
    await liveState.appendLogs(launch._id, "echo_node", [{ message: "hi" }]);
    await liveState.setChildren(launch._id, "echo_node", { a: "child-1" });

    const archived = await archiveLaunch(launch._id);

    expect(archived).toBe("archived");
    const nodes = await history.readNodes(launch._id);
    expect(nodes.map(({ node }) => node)).toEqual([
      ...launch.pipeline.nodes.keys(),
    ]);
    expect(await archivedNode()).toMatchObject({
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

    expect(await archivedNode()).toMatchObject({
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

    const node = await archivedNode();
    expect(node.inputs).toMatchObject({ truncated: true });
    expect(node).not.toHaveProperty("inputDefaults");
  });

  it("writes no inputDefaults for a Node whose inputs differ from the defaults", async () => {
    await liveState.create(launch, INPUTS);

    await archiveLaunch(launch._id);

    expect(await archivedNode()).not.toHaveProperty("inputDefaults");
  });

  it("replaces what an earlier archive wrote", async () => {
    await liveState.create(launch, INPUTS);
    await archiveLaunch(launch._id);
    await liveState.appendLogs(launch._id, "echo_node", [{ message: "late" }]);

    await archiveLaunch(launch._id);

    const nodes = await history.readNodes(launch._id);
    expect(nodes).toHaveLength(launch.pipeline.nodes.size);
    expect((await archivedNode()).logs.lines).toEqual([{ message: "late" }]);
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

    expect((await storedLaunch())["failures"]).toEqual([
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
    ]);
  });

  it("stores the pipeline's hash, errors, failures and outputs on the Launch, never the pipeline or its environment", async () => {
    await liveState.create(launch, INPUTS);

    await archiveLaunch(launch._id);

    const hash = pipelineHash(toPlain(launch.pipeline));
    expect(await storedLaunch()).toEqual({
      _id: launch._id,
      launchedAt: launch.launchedAt,
      pipelineHash: hash,
      errors: [],
      failures: [],
      archived: { at: expect.any(Date), outputs: {}, outputData: {} },
    });
    expect(await history.readPipeline(hash)).toEqual(toPlain(launch.pipeline));
  });

  it("keeps output data rendered while the archive was taken", async () => {
    await liveState.create(launch, INPUTS);
    // a render lands in live state after the first read, before the marker
    const completeArchive = history.completeArchive.bind(history);
    vi.spyOn(history, "completeArchive").mockImplementation(async (...args) => {
      await liveState.setOutputData(launch._id, "result", { value: "late" });
      await completeArchive(...args);
    });

    await archiveLaunch(launch._id);

    expect(await storedLaunch()).toMatchObject({
      archived: { outputData: { result: { value: "late" } } },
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
    expect(await storedLaunch()).not.toHaveProperty("archived");
    expect(liveStore.ttl(LAUNCH(launch._id))).toBeGreaterThan(
      LAUNCH_ARCHIVED_GRACE
    );
  });

  it("stores the recorded outcome when recording could not", async () => {
    await liveState.create(launch, INPUTS);
    await liveState.markRunRecorded(launch._id, "done");

    await archiveLaunch(launch._id);

    expect(await storedLaunch()).toMatchObject({ status: "done" });
  });

  it("stores why the launch was interrupted when recording could not", async () => {
    await liveState.create(launch, INPUTS);
    await liveState.interrupt(launch._id, "caller_ended");
    await liveState.markRunRecorded(launch._id, "interrupted");

    await archiveLaunch(launch._id);

    expect(await storedLaunch()).toMatchObject({
      status: "interrupted",
      interruptCause: "caller_ended",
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

    expect(await storedLaunch()).not.toHaveProperty("interruptCause");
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

    const node = await archivedNode();
    expect(node.inputs).toMatchObject({ truncated: true });
    expect(node).not.toHaveProperty("inputDefaults");
  });

  it("replaces a value over the limit by its size", async () => {
    const text = "x".repeat(ARCHIVE_VALUE_LIMIT);
    await liveState.create(launch, [
      { node: "echo_node", input: "text", value: text },
    ]);

    await archiveLaunch(launch._id);

    expect((await archivedNode()).inputs).toEqual({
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

    expect((await archivedNode()).logs).toEqual({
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

    const node = await archivedNode();
    expect(node.children).toMatchObject({ truncated: true });
    expect(node.inputs).toMatchObject({ truncated: true });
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

    const node = await archivedNode();
    expect(node.status).toEqual(status);
    expect(node.progress).toEqual(progress);
  });

  it("cuts a long error message but keeps the status of a failed Node", async () => {
    await liveState.create(launch, INPUTS);
    const error = "x".repeat(ARCHIVE_ERROR_LIMIT + 1);
    spyOnLiveState("status").mockResolvedValue({ state: "error", error });

    await archiveLaunch(launch._id);

    expect((await archivedNode()).status).toEqual({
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
    expect(await archivedNode()).not.toBeNull();
  });

  it("writes no Nodes for a Launch deleted before it was archived", async () => {
    await liveState.create(launch, INPUTS);
    history.clear();

    const archived = await archiveLaunch(launch._id);

    expect(archived).toBe("gone");
    expect(await history.readNodes(launch._id)).toEqual([]);
  });

  it("writes nothing when the live state is gone", async () => {
    const archive = vi.spyOn(history, "archive");

    const archived = await archiveLaunch("launch-gone");

    expect(archived).toBe("gone");
    expect(archive).not.toHaveBeenCalled();
  });
});
