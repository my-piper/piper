import { toInstance } from "utils/transform";
import { secondsInDay } from "date-fns";
import { NodeProgress, NodeStatus } from "models/node";
import { Pipeline, PipelineOutput } from "models/pipeline";
import { LaunchLiveState } from "packages/launches/live-state/live-state";
import {
  ACTIVE_SCOPES,
  LAUNCH,
  LAUNCH_ACTIVE_UNTIL,
  LAUNCH_INTERRUPT_CAUSE,
  LAUNCH_INTERRUPTED,
  LAUNCH_WAITING_HEARTBEAT_EXPIRED,
  launchExpired,
  NODE_INPUT,
  NODE_PROCESSING_LOCK,
  PIPELINE_OUTPUT,
  SCOPES_MAX_CONCURRENT,
  UNSTARTED_LAUNCHES,
  setLaunchKeepDays,
} from "packages/launches/live-state/keys";
import { MemoryStore } from "packages/launches/live-state/memory-store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";

let store: MemoryStore;
let state: LaunchLiveState;
let launch: ReturnType<typeof launchFixture>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  store = new MemoryStore();
  state = new LaunchLiveState(store);
  launch = launchFixture();
});

const json = '{"answer":42}';

function twoOutputs() {
  launch.pipeline.outputs.set(
    "summary",
    toInstance(
      {
        type: "string",
        flows: { summary_flow: { from: "sink_node", output: "summary" } },
      },
      PipelineOutput
    )
  );
}

describe("the Launch live state", () => {
  it("stores a new launch with its inputs and queues it in its scope", async () => {
    await state.create(launch, [
      { node: "echo_node", input: "enabled", value: false },
      { node: "echo_node", input: "count", value: 0 },
    ]);

    expect((await state.get(launch._id))._id).toBe(launch._id);
    expect(
      await state.inputs(
        launch._id,
        "echo_node",
        launch.pipeline.nodes.get("echo_node").inputs
      )
    ).toEqual({ enabled: false, count: 0 });
    await state.beat(launch._id);
    expect(await state.scopeQueue("scope_test", 10)).toMatchObject({
      waiting: 1,
      live: [launch._id],
    });
  });

  it("expires every key of a launch after launchExpired()", async () => {
    await state.create(launch, [
      { node: "echo_node", input: "enabled", value: true },
    ]);
    await state.nodeCompleted(
      launch,
      "echo_node",
      {
        outputs: { result: json },
        processed: true,
        pipelineOutputs: { result: json },
      },
      null
    );
    await state.nodeFailed(
      launch._id,
      "sink_node",
      "broken",
      { outcome: "exhausted" },
      null
    );

    expect(launchExpired()).toBe(secondsInDay * 7);
    expect(store.ttl(LAUNCH(launch._id))).toBe(launchExpired());
    expect(store.ttl(NODE_INPUT(launch._id, "echo_node", "enabled"))).toBe(
      launchExpired()
    );
    vi.advanceTimersByTime(launchExpired() * 1000);
    expect(store.keys()).toEqual([
      "scope_test",
      ACTIVE_SCOPES,
      SCOPES_MAX_CONCURRENT,
      UNSTARTED_LAUNCHES,
    ]);
  });

  it("expires a new launch after the days set by setLaunchKeepDays()", async () => {
    setLaunchKeepDays(2);
    try {
      await state.create(launch, [
        { node: "echo_node", input: "enabled", value: true },
      ]);

      expect(store.ttl(LAUNCH(launch._id))).toBe(secondsInDay * 2);
      expect(store.ttl(NODE_INPUT(launch._id, "echo_node", "enabled"))).toBe(
        secondsInDay * 2
      );
    } finally {
      setLaunchKeepDays(7);
    }
  });

  it("keeps the expiry of a launch that starts later", async () => {
    await state.create(launch, []);
    vi.advanceTimersByTime(60_000);
    launch.startedAt = new Date();

    await state.started(launch);

    expect((await state.get(launch._id)).startedAt).toEqual(launch.startedAt);
    expect(store.ttl(LAUNCH(launch._id))).toBe(launchExpired() - 60);
  });

  it("reports a missing launch", async () => {
    expect(await state.get("missing")).toBeNull();
    expect(await state.exists("missing")).toBe(false);
  });

  it("records when a launch was interrupted", async () => {
    expect(await state.interruptedAt(launch._id)).toBeNull();

    await state.interrupt(launch._id, "user");

    expect(await state.interruptedAt(launch._id)).toEqual(EXECUTION_TIME);
  });

  describe("an interrupt", () => {
    beforeEach(async () => {
      await state.create(launch, []);
    });

    it.each([
      {
        other: "done",
        settle: () =>
          state.nodeCompleted(launch, "sink_node", { processed: true }, null),
        status: { state: "done" },
      },
      {
        other: "failed",
        settle: () =>
          state.nodeFailed(
            launch._id,
            "sink_node",
            "broken",
            { outcome: "exhausted" },
            null
          ),
        status: { state: "error", error: "broken" },
      },
    ])(
      "stops the running nodes and leaves a $other one",
      async ({ settle, status }) => {
        await state.nodeStarted(launch._id, "echo_node", "run-1");
        await settle();

        const stopped = await state.interrupt(launch._id, "user");

        expect(stopped).toEqual(["echo_node"]);
        expect(await state.status(launch._id, "echo_node")).toEqual({
          state: "stopped",
        });
        expect(await state.status(launch._id, "sink_node")).toEqual(status);
      }
    );

    it("stops nothing again or of a launch that expired", async () => {
      await state.nodeStarted(launch._id, "echo_node", "run-1");
      await state.interrupt(launch._id, "user");

      const again = await state.interrupt(launch._id, "user");
      const missing = await state.interrupt("missing", "user");

      expect(again).toEqual([]);
      expect(missing).toEqual([]);
      expect(await state.interruptedAt("missing")).toEqual(EXECUTION_TIME);
    });

    it("keeps the first cause of a launch interrupted again", async () => {
      await state.interrupt(launch._id, "caller_ended");

      await state.interrupt(launch._id, "user");

      expect(await state.interruptCause(launch._id)).toBe("caller_ended");
      expect(store.ttl(LAUNCH_INTERRUPT_CAUSE(launch._id))).toBe(
        launchExpired()
      );
    });

    it.each([
      { name: "is not interrupted", stored: null },
      // as a Launch interrupted before causes were kept
      { name: "has an interrupt time alone", stored: null, flagged: true },
      { name: "holds an unknown value", stored: "whatever" },
    ])("reads no cause of a launch that $name", async ({ stored, flagged }) => {
      await store.exec([
        ...(flagged
          ? [
              {
                op: "set" as const,
                key: LAUNCH_INTERRUPTED(launch._id),
                value: EXECUTION_TIME.toISOString(),
              },
            ]
          : []),
        ...(stored
          ? [
              {
                op: "set" as const,
                key: LAUNCH_INTERRUPT_CAUSE(launch._id),
                value: stored,
              },
            ]
          : []),
      ]);

      const cause = await state.interruptCause(launch._id);
      const activity = (await state.activity([launch._id])).get(launch._id);

      expect(cause).toBeNull();
      expect(activity.interruptCause).toBeNull();
      expect(activity.interrupted).toBe(!!flagged);
    });

    it.each([
      {
        late: "completion",
        // by the run that still holds the lock
        write: () =>
          state.nodeCompleted(
            launch,
            "echo_node",
            { processed: true },
            "run-1"
          ),
      },
      {
        late: "failure",
        write: () =>
          state.nodeFailed(
            launch._id,
            "echo_node",
            "broken",
            { outcome: "fatal" },
            "run-1"
          ),
      },
      {
        late: "start",
        // another run, once the stopped one let go of the lock
        write: async () => {
          await state.nodeStopped(launch._id, "echo_node", "run-1");
          await state.nodeStarted(launch._id, "echo_node", "run-2");
        },
      },
    ])("keeps a stopped node stopped after a late $late", async ({ write }) => {
      await state.nodeStarted(launch._id, "echo_node", "run-1");
      await state.interrupt(launch._id, "user");

      await write();

      expect(await state.status(launch._id, "echo_node")).toEqual({
        state: "stopped",
      });
    });

    it("keeps a stopped node stopped when a late completion reruns it", async () => {
      await state.nodeStarted(launch._id, "sink_node", "run-1");
      await state.interrupt(launch._id, "user");

      await state.nodeCompleted(
        launch,
        "echo_node",
        {
          processed: true,
          rerun: ["sink_node"],
        },
        null
      );

      expect(await state.status(launch._id, "sink_node")).toEqual({
        state: "stopped",
      });
    });

    it("never marks a node that has not run", async () => {
      await state.interrupt(launch._id, "user");

      await state.nodeStarted(launch._id, "echo_node", "run-1");

      expect(await state.status(launch._id, "echo_node")).toBeNull();
      expect(await state.status(launch._id, "sink_node")).toBeNull();
    });
  });

  it("drops dead launches from a scope and keeps the live ones in order", async () => {
    for (const id of ["first", "dead", "second"]) {
      await state.create(Object.assign(launchFixture(), { _id: id }), []);
    }
    // the heartbeats they joined with lapse; two of them beat again
    vi.advanceTimersByTime(LAUNCH_WAITING_HEARTBEAT_EXPIRED * 1000);
    await state.beat("first");
    await state.beat("second");

    const queue = await state.scopeQueue("scope_test", 5);

    expect(queue).toEqual({
      waiting: 3,
      live: ["first", "second"],
      unstarted: new Set(["first", "second"]),
      dropped: { ended: 0, lapsed: 1 },
    });
    expect(await state.scopeQueue("scope_test", 5)).toEqual({
      waiting: 2,
      live: ["first", "second"],
      unstarted: new Set(["first", "second"]),
      dropped: { ended: 0, lapsed: 0 },
    });
    vi.advanceTimersByTime(30_000);
    expect(await state.scopeQueue("scope_test", 5)).toEqual({
      waiting: 2,
      live: [],
      unstarted: new Set(),
      dropped: { ended: 0, lapsed: 2 },
    });
    expect(await state.scopeQueue("scope_test", 5)).toEqual({
      waiting: 0,
      live: [],
      unstarted: new Set(),
      dropped: { ended: 0, lapsed: 0 },
    });
  });

  it("keeps a waiting launch's heartbeat past one late slow re-check", async () => {
    await state.beatWaiting("waiting");

    vi.advanceTimersByTime(LAUNCH_WAITING_HEARTBEAT_EXPIRED * 1000 - 1000);
    const kept = await state.heartbeat("waiting");
    vi.advanceTimersByTime(2000);

    expect(kept).not.toBeNull();
    expect(await state.heartbeat("waiting")).toBeNull();
  });

  it("gives a woken launch's mark to one taker", async () => {
    await state.wake("waiting");

    const takes = [
      await state.takeWake("waiting"),
      await state.takeWake("waiting"),
    ];

    expect(takes).toEqual([true, false]);
  });

  it("counts a launch two reads drop at once a single time", async () => {
    await state.create(Object.assign(launchFixture(), { _id: "dead" }), []);
    vi.advanceTimersByTime(LAUNCH_WAITING_HEARTBEAT_EXPIRED * 1000);

    const reads = await Promise.all([
      state.scopeQueue("scope_test", 5),
      state.scopeQueue("scope_test", 5),
    ]);

    expect(reads.map(({ dropped }) => dropped.lapsed)).toEqual(
      expect.arrayContaining([0, 1])
    );
    expect(reads.map(({ live }) => live)).toEqual([[], []]);
  });

  describe("a node", () => {
    it("is locked while it runs and released when it stops", async () => {
      await state.nodeStarted(launch._id, "echo_node", "run-1");

      expect(await state.isProcessing(launch._id, "echo_node")).toBe(true);
      expect(await state.status(launch._id, "echo_node")).toEqual({
        state: "running",
      });
      await state.nodeStopped(launch._id, "echo_node", "run-1");
      expect(await state.isProcessing(launch._id, "echo_node")).toBe(false);
    });

    it("releases a processing lock left by a dead worker", async () => {
      await state.nodeStarted(launch._id, "echo_node", "run-1");

      vi.advanceTimersByTime(20_000);

      expect(await state.isProcessing(launch._id, "echo_node")).toBe(false);
    });

    it("lets one run take the lock and tells another who holds it", async () => {
      await state.nodeStarted(launch._id, "echo_node", "run-1");
      await state.nodeCompleted(
        launch,
        "echo_node",
        { processed: false },
        "run-1"
      );

      const start = await state.nodeStarted(launch._id, "echo_node", "run-2");

      expect(start).toEqual({ holder: "run-1" });
      // the loser does not mark the node running again
      expect(await state.status(launch._id, "echo_node")).toEqual({
        state: "done",
      });
      expect(store.ttl(NODE_PROCESSING_LOCK(launch._id, "echo_node"))).toBe(20);
    });

    it("gives the lock to the next run once the holder released it", async () => {
      await state.nodeStarted(launch._id, "echo_node", "run-1");
      await state.nodeStopped(launch._id, "echo_node", "run-1");

      const start = await state.nodeStarted(launch._id, "echo_node", "run-2");

      expect(start).toEqual({ started: true });
    });

    it.each([
      { owner: "run-1", extended: true, ttl: 20 },
      { owner: "run-2", extended: false, ttl: 5 },
    ])(
      "extends the lock on a heartbeat of its holder only ($owner)",
      async ({ owner, extended, ttl }) => {
        await state.nodeStarted(launch._id, "echo_node", "run-1");
        vi.advanceTimersByTime(15_000);

        const beat = await state.nodeBeats(launch._id, "echo_node", owner);

        expect(beat).toBe(extended);
        expect(await state.heartbeat(launch._id)).toBe(
          new Date(EXECUTION_TIME.getTime() + 15_000).toISOString()
        );
        expect(store.ttl(NODE_PROCESSING_LOCK(launch._id, "echo_node"))).toBe(
          ttl
        );
      }
    );

    it("does not take a lock back on a heartbeat after it lapsed", async () => {
      await state.nodeStarted(launch._id, "echo_node", "run-1");
      vi.advanceTimersByTime(20_000);

      const beat = await state.nodeBeats(launch._id, "echo_node", "run-1");

      expect(beat).toBe(false);
      expect(await state.isProcessing(launch._id, "echo_node")).toBe(false);
    });

    it.each([
      { owner: "run-1", processing: false },
      { owner: "run-2", processing: true },
    ])(
      "releases the lock only for its holder ($owner)",
      async ({ owner, processing }) => {
        await state.nodeStarted(launch._id, "echo_node", "run-1");

        await state.nodeStopped(launch._id, "echo_node", owner);

        expect(await state.isProcessing(launch._id, "echo_node")).toBe(
          processing
        );
      }
    );

    it("keeps its state and progress when it repeats", async () => {
      await state.nodeRepeats(
        launch._id,
        "echo_node",
        "job-1",
        {
          dueAt: 1234,
          state: { page: 2 },
          progress: { total: 10, processed: 2 },
        },
        null
      );

      expect(await state.state(launch._id, "echo_node")).toEqual({ page: 2 });
      expect(await state.progress(launch._id, "echo_node")).toEqual({
        total: 10,
        processed: 2,
      });
      expect(await state.dueAt(launch._id, "echo_node", "job-1")).toBe(1234);
    });

    describe("that repeats", () => {
      beforeEach(async () => {
        await state.nodeStarted(launch._id, "echo_node", "run-1", "job-1");
        await state.nodeRepeats(
          launch._id,
          "echo_node",
          "job-1",
          { dueAt: 1234 },
          "run-1"
        );
        await state.nodeStopped(launch._id, "echo_node", "run-1");
      });

      it.each([
        { job: "job-2", start: { repeatJob: "job-1" }, processing: false },
        { job: null, start: { repeatJob: "job-1" }, processing: false },
        { job: "job-1", start: { started: true }, processing: true },
      ])(
        "gives the lock to $job: $start",
        async ({ job, start, processing }) => {
          const actual = await state.nodeStarted(
            launch._id,
            "echo_node",
            "run-2",
            job
          );

          expect(actual).toEqual(start);
          expect(await state.isProcessing(launch._id, "echo_node")).toBe(
            processing
          );
        }
      );

      it("lets another job wait for a run in flight", async () => {
        await state.nodeStarted(launch._id, "echo_node", "run-2", "job-1");

        const start = await state.nodeStarted(
          launch._id,
          "echo_node",
          "run-3",
          "job-2"
        );

        expect(start).toEqual({ holder: "run-2" });
      });

      it.each([
        {
          end: "completes",
          apply: async () => {
            await state.nodeStarted(launch._id, "echo_node", "run-2", "job-1");
            await state.nodeCompleted(
              launch,
              "echo_node",
              { processed: false },
              "run-2"
            );
          },
          repeatJob: null,
        },
        {
          end: "fails for good",
          apply: () =>
            state.nodeFailed(
              launch._id,
              "echo_node",
              "boom",
              { outcome: "exhausted", job: "job-1" },
              null
            ),
          repeatJob: null,
        },
        {
          end: "fails fatally",
          apply: () =>
            state.nodeFailed(
              launch._id,
              "echo_node",
              "boom",
              { outcome: "fatal", job: "job-1" },
              null
            ),
          repeatJob: null,
        },
        {
          end: "sees another job fail for good",
          apply: () =>
            state.nodeFailed(
              launch._id,
              "echo_node",
              "boom",
              { outcome: "exhausted", job: "job-2" },
              null
            ),
          repeatJob: "job-1",
        },
        {
          end: "fails and retries",
          apply: () =>
            state.nodeFailed(
              launch._id,
              "echo_node",
              "boom",
              { outcome: "retry", job: "job-1", dueAt: 1 },
              null
            ),
          repeatJob: "job-1",
        },
        {
          end: "is given up by its job",
          apply: () => state.repeatEnded(launch._id, "echo_node", "job-1"),
          repeatJob: null,
        },
        {
          end: "is given up by another job",
          apply: () => state.repeatEnded(launch._id, "echo_node", "job-2"),
          repeatJob: "job-1",
        },
        {
          end: "is passed on by its job",
          apply: () =>
            state.passRepeat(launch._id, "echo_node", "job-1", "retry-1"),
          repeatJob: "retry-1",
        },
        {
          end: "is passed on by another job",
          apply: () =>
            state.passRepeat(launch._id, "echo_node", "job-2", "retry-2"),
          repeatJob: "job-1",
        },
      ])(
        "repeats from $repeatJob when it $end",
        async ({ apply, repeatJob }) => {
          await apply();

          expect(await state.repeatJob(launch._id, "echo_node")).toBe(
            repeatJob
          );
        }
      );

      it("does not record a repeat of a run that lost its lock", async () => {
        await state.nodeStarted(launch._id, "echo_node", "run-2", "job-1");
        await state.nodeStopped(launch._id, "echo_node", "run-2");

        const kept = await state.nodeRepeats(
          launch._id,
          "echo_node",
          "job-1",
          { dueAt: 5678 },
          "run-2"
        );

        expect(kept).toBe(false);
        expect(await state.repeatJob(launch._id, "echo_node")).toBe("job-1");
        expect(await state.dueAt(launch._id, "echo_node", "job-1")).toBe(1234);
      });
    });

    it("reads the status and progress of several nodes at once", async () => {
      await state.nodeStarted(launch._id, "echo_node", "run-1");
      await state.nodeRepeats(
        launch._id,
        "echo_node",
        "job-1",
        {
          dueAt: 1,
          progress: { total: 10, processed: 2 },
        },
        "run-1"
      );

      const read = await state.nodesProgress(launch._id, [
        "echo_node",
        "sink_node",
      ]);

      expect(read).toEqual(
        new Map([
          [
            "echo_node",
            {
              status: new NodeStatus({ state: "running" }),
              progress: new NodeProgress({ total: 10, processed: 2 }),
            },
          ],
          ["sink_node", { status: null, progress: null }],
        ])
      );
    });

    it("reads no node progress for no nodes", async () => {
      const read = await state.nodesProgress(launch._id, []);

      expect(read).toEqual(new Map());
    });

    it("fills downstream inputs and flows and reruns the next node", async () => {
      await state.nodeCompleted(launch, "sink_node", { processed: true }, null);
      await state.nodeRepeats(
        launch._id,
        "sink_node",
        "job-1",
        {
          dueAt: 1,
          state: { page: 2 },
        },
        null
      );

      await state.nodeCompleted(
        launch,
        "echo_node",
        {
          outputs: { result: json },
          processed: true,
          inputs: [{ node: "sink_node", input: "value", value: json }],
          flows: [{ node: "sink_node", flow: "result_flow" }],
          rerun: ["sink_node"],
        },
        null
      );

      expect(await state.nodeOutputs(launch._id, "echo_node")).toEqual({
        result: json,
      });
      expect(await state.isProcessed(launch._id, "echo_node")).toBe(true);
      expect(await state.status(launch._id, "echo_node")).toEqual({
        state: "done",
      });
      expect(
        await state.inputs(
          launch._id,
          "sink_node",
          launch.pipeline.nodes.get("sink_node").inputs
        )
      ).toEqual({ value: json });
      expect(
        await state.isFlowDone(launch._id, "sink_node", "result_flow")
      ).toBe(true);
      expect(await state.isProcessed(launch._id, "sink_node")).toBe(false);
      expect(await state.status(launch._id, "sink_node")).toBeNull();
      expect(await state.state(launch._id, "sink_node")).toBeNull();
    });

    it("clears its own inputs that the result resets", async () => {
      await state.create(launch, [
        { node: "echo_node", input: "enabled", value: true },
      ]);

      await state.nodeCompleted(
        launch,
        "echo_node",
        {
          processed: false,
          resetInputs: ["enabled"],
        },
        null
      );

      expect(
        await state.inputs(
          launch._id,
          "echo_node",
          launch.pipeline.nodes.get("echo_node").inputs
        )
      ).toEqual({});
      expect(await state.isProcessed(launch._id, "echo_node")).toBe(false);
    });
  });

  describe("finishing", () => {
    beforeEach(async () => {
      await state.create(launch, []);
    });

    it("finishes the launch when its node fills the last output", async () => {
      const { finished } = await state.nodeCompleted(
        launch,
        "echo_node",
        {
          processed: true,
          pipelineOutputs: { result: json },
        },
        null
      );

      expect(finished).toBe(true);
      expect((await state.endSigns(launch)).outputsSet).toBe(true);
      expect(await state.outputs(launch)).toEqual(new Map([["result", json]]));
    });

    it("does not finish a completion that gives no pipeline output", async () => {
      await state.nodeCompleted(
        launch,
        "echo_node",
        {
          processed: true,
          pipelineOutputs: { result: json },
        },
        null
      );

      const { finished } = await state.nodeCompleted(
        launch,
        "sink_node",
        {
          processed: true,
        },
        null
      );

      expect(finished).toBe(false);
    });

    it("counts an output once however many flows feed it", async () => {
      launch.pipeline.outputs = toInstance(
        {
          outputs: {
            result: {
              type: "json",
              flows: {
                result_flow: { from: "echo_node", output: "result" },
                late_flow: { from: "sink_node", output: "result" },
              },
            },
            summary: {
              type: "string",
              flows: { summary_flow: { from: "sink_node", output: "summary" } },
            },
          },
        },
        Pipeline
      ).outputs;

      const { finished } = await state.nodeCompleted(
        launch,
        "echo_node",
        {
          processed: true,
          pipelineOutputs: { result: json },
        },
        null
      );

      expect(finished).toBe(false);
      expect((await state.endSigns(launch)).outputsSet).toBe(false);
    });

    it("finishes when an output without flows stays empty", async () => {
      launch.pipeline.outputs.set(
        "unused",
        toInstance({ type: "string" }, PipelineOutput)
      );

      const { finished } = await state.nodeCompleted(
        launch,
        "echo_node",
        {
          processed: true,
          pipelineOutputs: { result: json },
        },
        null
      );

      expect(finished).toBe(true);
    });

    it("sees the outputs other nodes gave before", async () => {
      twoOutputs();
      await state.nodeCompleted(
        launch,
        "sink_node",
        {
          processed: true,
          pipelineOutputs: { summary: "done" },
        },
        null
      );

      const { finished } = await state.nodeCompleted(
        launch,
        "echo_node",
        {
          processed: true,
          pipelineOutputs: { result: json },
        },
        null
      );

      expect(finished).toBe(true);
      expect(await state.output(launch, "summary")).toBe("done");
      expect(await state.output(launch, "missing")).toBeUndefined();
      expect((await state.endSigns(launch)).outputsSet).toBe(true);
    });

    it("writes a completion in one batch", async () => {
      const exec = vi.spyOn(store, "exec");

      await state.nodeCompleted(
        launch,
        "echo_node",
        {
          outputs: { result: json },
          processed: true,
          inputs: [{ node: "sink_node", input: "value", value: json }],
          flows: [{ node: "sink_node", flow: "result_flow" }],
          rerun: ["sink_node"],
          pipelineOutputs: { result: json },
        },
        null
      );

      expect(exec).toHaveBeenCalledOnce();
      expect((await state.endSigns(launch)).outputsSet).toBe(true);
      expect(await state.output(launch, "result")).toBe(json);
      expect(store.keys()).toContain(PIPELINE_OUTPUT(launch._id, "result"));
    });
  });

  describe("a failure", () => {
    it.each([
      { outcome: "exhausted" as const, errors: ["earlier", "broken"] },
      { outcome: "fatal" as const, errors: ["broken", "earlier"] },
    ])(
      "records the $outcome error once in the launch",
      async ({ outcome, errors }) => {
        await state.nodeFailed(
          launch._id,
          "sink_node",
          "earlier",
          { outcome: "exhausted" },
          null
        );

        await state.nodeFailed(
          launch._id,
          "echo_node",
          "broken",
          {
            outcome,
          },
          null
        );

        expect(await state.errors(launch._id)).toEqual(errors);
        expect(await state.status(launch._id, "echo_node")).toEqual({
          state: "error",
          error: "broken",
        });
      }
    );

    it("records each error with its node, failed child and cause, in the order of the errors", async () => {
      await state.nodeFailed(
        launch._id,
        "sink_node",
        "earlier",
        { outcome: "exhausted" },
        null
      );

      await state.nodeFailed(
        launch._id,
        "echo_node",
        "child failed",
        { outcome: "fatal", child: "child-1", cause: "timeout" },
        null
      );

      expect(await state.failures(launch._id)).toEqual([
        {
          node: "echo_node",
          message: "child failed",
          kind: "app",
          child: "child-1",
          cause: "timeout",
        },
        { node: "sink_node", message: "earlier", kind: "app" },
      ]);
    });

    it("records a fatal user error as one the user caused", async () => {
      await state.nodeFailed(
        launch._id,
        "echo_node",
        "Bad input",
        { outcome: "fatal", user: true },
        null
      );

      expect(await state.failures(launch._id)).toEqual([
        { node: "echo_node", message: "Bad input", kind: "user" },
      ]);
    });

    it("keeps a retried node out of the launch errors", async () => {
      await state.nodeFailed(
        launch._id,
        "echo_node",
        "flaky",
        {
          outcome: "retry",
          job: "job-1",
          dueAt: 1234,
        },
        null
      );

      expect(await state.errors(launch._id)).toEqual([]);
      expect(await state.failures(launch._id)).toEqual([]);
      expect(await state.dueAt(launch._id, "echo_node", "job-1")).toBe(1234);
      expect(await state.status(launch._id, "echo_node")).toEqual({
        state: "error",
        error: "flaky",
      });
    });
  });

  describe("the outcome of a run", () => {
    // what an outcome of echo_node writes, as the live state reads it
    async function written() {
      const { _id } = launch;
      return {
        status: await state.status(_id, "echo_node"),
        processed: await state.isProcessed(_id, "echo_node"),
        outputs: await state.nodeOutputs(_id, "echo_node"),
        state: await state.state(_id, "echo_node"),
        progress: await state.progress(_id, "echo_node"),
        dueAt: await state.dueAt(_id, "echo_node", "job-1"),
        flowDone: await state.isFlowDone(_id, "sink_node", "result_flow"),
        pipelineOutputs: await state.outputs(launch),
        errors: await state.errors(_id),
      };
    }

    const outcomes = [
      {
        outcome: "completion",
        write: async (owner: string | null) =>
          (
            await state.nodeCompleted(
              launch,
              "echo_node",
              {
                outputs: { result: json },
                processed: true,
                inputs: [{ node: "sink_node", input: "value", value: json }],
                flows: [{ node: "sink_node", flow: "result_flow" }],
                rerun: ["sink_node"],
                pipelineOutputs: { result: json },
              },
              owner
            )
          ).applied,
        lands: {
          status: { state: "done" },
          processed: true,
          outputs: { result: json },
          flowDone: true,
        },
      },
      {
        outcome: "failure",
        write: (owner: string | null) =>
          state.nodeFailed(
            launch._id,
            "echo_node",
            "broken",
            { outcome: "fatal" },
            owner
          ),
        lands: {
          status: { state: "error", error: "broken" },
          errors: ["broken"],
        },
      },
      {
        outcome: "repeat",
        write: (owner: string | null) =>
          state.nodeRepeats(
            launch._id,
            "echo_node",
            "job-1",
            { dueAt: 1234, state: { page: 2 }, progress: { total: 10 } },
            owner
          ),
        lands: { state: { page: 2 }, dueAt: 1234 },
      },
    ];

    const lostLocks = [
      {
        lost: "the lock went to another run",
        lose: async () => {
          await state.nodeStopped(launch._id, "echo_node", "run-1");
          await state.nodeStarted(launch._id, "echo_node", "run-2");
        },
        writer: "run-1",
      },
      {
        lost: "the lock lapsed",
        lose: () => vi.advanceTimersByTimeAsync(21_000),
        writer: "run-1",
      },
      {
        lost: "a run holds the lock and the writer has none",
        lose: async () => null,
        writer: null,
      },
    ];

    beforeEach(async () => {
      await state.create(launch, []);
      await state.nodeStarted(launch._id, "echo_node", "run-1");
    });

    it.each(
      outcomes.flatMap((outcome) =>
        lostLocks.map((lostLock) => ({ ...outcome, ...lostLock }))
      )
    )("drops a $outcome when $lost", async ({ write, lose, writer }) => {
      await lose();
      const before = await written();

      const applied = await write(writer);

      expect(applied).toBe(false);
      expect(await written()).toEqual(before);
    });

    it.each(outcomes)(
      "applies a $outcome of the run that holds the lock",
      async ({ write, lands }) => {
        const applied = await write("run-1");

        expect(applied).toBe(true);
        expect(await written()).toMatchObject(lands);
      }
    );

    it("applies a failure with no owner while no run holds the lock", async () => {
      await state.nodeStopped(launch._id, "echo_node", "run-1");

      const applied = await state.nodeFailed(
        launch._id,
        "echo_node",
        "broken",
        { outcome: "exhausted" },
        null
      );

      expect(applied).toBe(true);
      expect(await state.status(launch._id, "echo_node")).toEqual({
        state: "error",
        error: "broken",
      });
    });

    it.each([
      {
        case: "no later run took the lock",
        later: async () => null,
        applied: true,
        errors: ["broken"],
      },
      {
        case: "a later run took the lock and released it",
        later: async () => {
          await state.nodeStarted(launch._id, "echo_node", "run-2");
          await state.nodeStopped(launch._id, "echo_node", "run-2");
        },
        applied: false,
        errors: [],
      },
      {
        case: "a later run holds the lock",
        later: () => state.nodeStarted(launch._id, "echo_node", "run-2"),
        applied: false,
        errors: [],
      },
    ])(
      "applies a failure of a released run only when $case",
      async ({ later, applied, errors }) => {
        await state.nodeStopped(launch._id, "echo_node", "run-1");
        await later();

        const landed = await state.nodeFailed(
          launch._id,
          "echo_node",
          "broken",
          { outcome: "fatal" },
          { released: "run-1" }
        );

        expect(landed).toBe(applied);
        expect(await state.errors(launch._id)).toEqual(errors);
      }
    );

    it("tells whether a run still holds the lock", async () => {
      const held = await state.isHeldBy(launch._id, "echo_node", "run-1");
      const other = await state.isHeldBy(launch._id, "echo_node", "run-2");

      expect(held).toBe(true);
      expect(other).toBe(false);
    });
  });

  describe("node logs", () => {
    it("keeps the newest 1000 lines and counts the dropped ones", async () => {
      const lines = (from: number, count: number) =>
        Array.from({ length: count }, (_, i) => ({ message: from + i }));
      await state.appendLogs(launch._id, "echo_node", lines(0, 999));

      await state.appendLogs(launch._id, "echo_node", lines(999, 4));

      const logs = await state.logs(launch._id, "echo_node");
      expect(logs.lines).toHaveLength(1000);
      expect(logs.lines[0]).toEqual({ message: 3 });
      expect(logs.dropped).toBe(3);
    });

    it("has no lines for a node that logged nothing", async () => {
      expect(await state.logs(launch._id, "echo_node")).toEqual({
        lines: [],
        dropped: 0,
      });
    });
  });

  describe("run records", () => {
    it("adds invocations to one open execution until it is closed", async () => {
      await state.addInvocation(launch._id, "echo_node", {
        startedAt: new Date(1000),
        finishedAt: 1500,
        waitMs: 100,
        durationMs: 500,
        attempt: 0,
      });
      await state.addInvocation(launch._id, "echo_node", {
        startedAt: new Date(3000),
        finishedAt: 3200,
        waitMs: 900,
        durationMs: 200,
        attempt: 1,
      });

      const open = await state.closeExecution(launch._id, "echo_node");

      expect(open).toEqual({
        startedAt: 1000,
        finishedAt: 3200,
        waitMs: 100,
        activeMs: 700,
        invocations: 2,
        attempts: 2,
      });
      expect(await state.closeExecution(launch._id, "echo_node")).toBeNull();
    });

    it("lets only the first outcome record the launch run", async () => {
      expect(await state.markRunRecorded(launch._id, "done")).toBe(true);
      expect(await state.markRunRecorded(launch._id, "error")).toBe(false);
    });
  });

  describe("activity", () => {
    const NOW = EXECUTION_TIME.getTime();

    async function activeUntil(id = launch._id) {
      return (await state.activity([id])).get(id).activeUntil;
    }

    it("keeps a launch active for 30 s after a heartbeat", async () => {
      await state.beat(launch._id);

      expect(await activeUntil()).toBe(NOW + 30_000);
    });

    it("keeps a launch active for 30 s after a planned job is due", async () => {
      await state.planned(launch._id, NOW + 5000);

      expect(await activeUntil()).toBe(NOW + 35_000);
    });

    it("keeps a launch active until 30 s after a repeat is due", async () => {
      await state.nodeRepeats(
        launch._id,
        "echo_node",
        "job-1",
        {
          dueAt: NOW + 600_000,
        },
        null
      );

      expect(await activeUntil()).toBe(NOW + 630_000);
    });

    it("keeps a launch active until 30 s after a retry is due", async () => {
      await state.nodeFailed(
        launch._id,
        "echo_node",
        "flaky",
        {
          outcome: "retry",
          job: "job-1",
          dueAt: NOW + 2000,
        },
        null
      );

      expect(await activeUntil()).toBe(NOW + 32_000);
    });

    it.each([{ outcome: "exhausted" as const }, { outcome: "fatal" as const }])(
      "does not keep a launch active after an $outcome failure",
      async (failure) => {
        await state.nodeFailed(
          launch._id,
          "echo_node",
          "broken",
          failure,
          null
        );

        expect(await activeUntil()).toBeNull();
      }
    );

    it("stores active-until in ms for as long as the launch lives", async () => {
      await state.beat(launch._id);

      const [stored] = await store.exec([
        { op: "get", key: LAUNCH_ACTIVE_UNTIL(launch._id) },
      ]);

      expect(stored).toBe(String(NOW + 30_000));
      expect(store.ttl(LAUNCH_ACTIVE_UNTIL(launch._id))).toBe(launchExpired());
    });

    it("reads the activity of several launches in one batch", async () => {
      const exec = vi.spyOn(store, "exec");
      await state.create(launch, []);
      await state.beat(launch._id);
      await state.markRunRecorded("ended", "error");
      await state.interrupt("stopped", "user");
      exec.mockClear();

      const read = await state.activity([
        launch._id,
        "ended",
        "stopped",
        "gone",
      ]);

      expect(exec).toHaveBeenCalledTimes(1);
      expect(read).toEqual(
        new Map([
          [
            launch._id,
            {
              recorded: null,
              interrupted: false,
              interruptCause: null,
              activeUntil: NOW + 30_000,
              heartbeat: true,
              live: true,
            },
          ],
          [
            "ended",
            {
              recorded: "error",
              interrupted: false,
              interruptCause: null,
              activeUntil: null,
              heartbeat: false,
              live: false,
            },
          ],
          [
            "stopped",
            {
              recorded: null,
              interrupted: true,
              interruptCause: "user",
              activeUntil: null,
              heartbeat: false,
              live: false,
            },
          ],
          [
            "gone",
            {
              recorded: null,
              interrupted: false,
              interruptCause: null,
              activeUntil: null,
              heartbeat: false,
              live: false,
            },
          ],
        ])
      );
    });

    it("reads no activity for no launches", async () => {
      const exec = vi.spyOn(store, "exec");

      const read = await state.activity([]);

      expect(read).toEqual(new Map());
      expect(exec).not.toHaveBeenCalled();
    });
  });
});
