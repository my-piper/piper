import {
  mongo,
  queues,
  connection,
  redis,
  nodeQueue,
  launchQueue,
} from "./runtime";
import { pipelineLaunch } from "./fixture";
import { Job, Queue, QueueEvents, Worker } from "bullmq";
// raw keys only where a test checks the Redis layout itself
import {
  LAUNCH,
  NODE_EXECUTION,
  NODE_PROCESSING_LOCK,
} from "packages/launches/live-state/keys";
import { liveState } from "packages/launches/live-state";
import { streams } from "app/streams";
import { toInstance, toPlain } from "utils/transform";
import { Launch } from "models/launch";
import { PipelineOutput } from "models/pipeline";
import { randomUUID } from "node:crypto";
import { execute } from "packages/deno/execute";
import { get, interrupt, run } from "packages/launches/launching";
import { NodeJobResult } from "types/node";
import { SandboxUnavailableError } from "types/errors";
import { RunLaunchJobResult } from "types/launch";
import { NodeExecution } from "enums/node-execution";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("packages/deno/execute", () => ({ execute: vi.fn() }));

const expectedOutput = { enabled: false, count: 0, text: "" };
const executeMock = vi.mocked(execute);
const executionsMock = vi.mocked(streams.pipeline.runs.executions.send);
const launchRunsMock = vi.mocked(streams.pipeline.runs.launches.send);

function nextResult(value: unknown) {
  return { result: { __type: "next", outputs: { result: value } }, logs: [] };
}

beforeEach(() => {
  executeMock.mockReset();
  executeMock.mockImplementation(async (script, _fn, payload) => {
    const { inputs } = payload as { inputs: Record<string, unknown> };
    return nextResult(script.includes("echo") ? inputs : inputs.value);
  });
});

async function finished(job: Job, queue = nodeQueue) {
  await vi.waitFor(async () => expect(await job.getState()).toBe("completed"), {
    timeout: 10_000,
    interval: 20,
  });
  return queue.getJob(job.id);
}

// waits until the launch has its outputs, then checks them. Its run may be
// recorded otherwise: some tests plan jobs the launch does not list
async function completedPipeline(id: string) {
  const launch = await liveState.get(id);
  await vi.waitFor(
    async () =>
      expect((await liveState.endSigns(launch)).outputsSet).toBe(true),
    {
      timeout: 10_000,
      interval: 20,
    }
  );
  expect(
    JSON.parse((await liveState.output(launch, "result")) as string)
  ).toEqual(expectedOutput);
  expect(await liveState.isProcessed(id, "sink_node")).toBe(true);
}

// a run releases its processing lock only after applying and following up
// its outcome, so a finished launch or a delayed job may still hold it briefly
async function locksReleased(id: string, nodes: string[]) {
  await vi.waitFor(
    async () => {
      for (const node of nodes) {
        expect(await liveState.isProcessing(id, node)).toBe(false);
      }
    },
    { timeout: 10_000, interval: 20 }
  );
}

// a finished launch leaves its scope after its outputs are written, so the
// scope list may still hold it briefly after completedPipeline
async function scopeLeft(scope: string) {
  await vi.waitFor(
    async () => expect(await redis.lRange(scope, 0, -1)).toEqual([]),
    { timeout: 10_000, interval: 20 }
  );
}

describe("launch storage and real node workers", () => {
  it("isolates the application Redis database from BullMQ's connection", async () => {
    const key = `isolation-${randomUUID()}`;

    await redis.set(key, "application");
    await connection.set(key, "queues");

    expect(await redis.get(key)).toBe("application");
    expect(await connection.get(key)).toBe("queues");
  });

  it("persists and retrieves a launch without losing nested models or falsy inputs", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };

    const launch = await run(source);
    const persisted = await mongo.launches.findOne({ _id: launch._id });
    const loaded = await get(launch._id);

    expect(persisted).toMatchObject({
      _id: launch._id,
      launchRequest: { inputs: expectedOutput },
    });
    expect(persisted).not.toHaveProperty("pipeline");
    expect(loaded).toBeInstanceOf(Launch);
    expect(loaded.launchedAt).toEqual(launch.launchedAt);
    expect(loaded.pipeline.nodes).toBeInstanceOf(Map);
    expect(toPlain(loaded)).toEqual(toPlain(launch));
    expect(await redis.ttl(LAUNCH(launch._id))).toBeGreaterThan(0);
    await expect(get(`missing-${randomUUID()}`)).rejects.toThrow("not found");
  });

  it("processes two nodes, propagates outputs, and releases processing locks", async () => {
    const source = pipelineLaunch();

    const launch = await run(source);
    await completedPipeline(launch._id);
    await locksReleased(launch._id, ["echo_node", "sink_node"]);

    expect(executeMock).toHaveBeenCalledTimes(2);
    for (const node of ["echo_node", "sink_node"]) {
      const outputs = await liveState.nodeOutputs(launch._id, node);
      expect(JSON.parse(outputs.result as string)).toEqual(expectedOutput);
      expect(await liveState.status(launch._id, node)).toMatchObject({
        state: "done",
      });
    }
  });

  it("ends a launch whose branch was skipped as done within moments", async () => {
    const source = pipelineLaunch();
    // echo_node gives this one, sink_node never gives `result`
    source.pipeline.outputs.set(
      "echoed",
      toInstance(
        {
          type: "json",
          flows: { echoed_flow: { from: "echo_node", output: "result" } },
        },
        PipelineOutput
      )
    );
    executeMock.mockImplementation(async (script) =>
      script.includes("echo")
        ? nextResult(expectedOutput)
        : { result: { __type: "next", outputs: {} }, logs: [] }
    );

    const launch = await run(source);
    await vi.waitFor(
      async () => {
        const stored = await mongo.launches.findOne({ _id: launch._id });
        expect(stored).toMatchObject({ status: "done" });
      },
      { timeout: 10_000, interval: 20 }
    );

    expect(await liveState.output(launch, "result")).toBeUndefined();
    expect(
      JSON.parse((await liveState.output(launch, "echoed")) as string)
    ).toEqual(expectedOutput);
    expect(await liveState.nothingLeft(launch._id)).toBe(true);
    expect(await liveState.errors(launch._id)).toEqual([]);
  });

  it("ignores a second delivery after the node has completed", async () => {
    const launch = await run(pipelineLaunch());
    await completedPipeline(launch._id);

    const duplicate = await queues.nodes.process.rapid.plan({
      launch: launch._id,
      node: "echo_node",
    });
    const result = await finished(duplicate);

    expect(result.returnvalue).toBe(
      NodeJobResult.NODE_HAS_BEEN_PROCESSED_ALREADY
    );
    expect(executeMock).toHaveBeenCalledTimes(2);
  });

  it("re-plans delivery as one delayed retry while a real Redis processing lock is held", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    const key = NODE_PROCESSING_LOCK(launch._id, "echo_node");
    await redis.setEx(key, 30, "another-worker");

    const duplicates = await Promise.all(
      [1, 2].map(() =>
        queues.nodes.process.rapid.plan({
          launch: launch._id,
          node: "echo_node",
        })
      )
    );
    const results = await Promise.all(duplicates.map((job) => finished(job)));
    const retry = await nodeQueue.getJob(
      `${launch._id}-echo_node-retry-another-worker`
    );

    expect(results.map((result) => result.returnvalue)).toEqual([
      NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY,
      NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY,
    ]);
    expect(await retry.getState()).toBe("delayed");
    expect(retry.opts.delay).toBe(10_000);
    expect(await nodeQueue.getDelayedCount()).toBe(1);
    expect(await redis.get(key)).toBe("another-worker");
    expect(await redis.ttl(key)).toBeGreaterThan(0);
    expect(executeMock).not.toHaveBeenCalled();
    await retry.remove();
  });

  it("retries a failed execution and releases its Redis lock before retrying", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    executeMock.mockRejectedValueOnce(new Error("Temporary Deno failure"));

    const job = await queues.nodes.process.rapid.plan(
      { launch: launch._id, node: "echo_node" },
      { attempts: 2, backoff: { type: "fixed", delay: 100 } }
    );
    const result = await finished(job);
    await completedPipeline(launch._id);

    expect(result.attemptsMade).toBe(2);
    expect(executeMock).toHaveBeenCalledTimes(3);
    await locksReleased(launch._id, ["echo_node"]);
  });

  it("resumes RepeatNode as a delayed job without spending a failed attempt", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    executeMock.mockResolvedValueOnce({
      result: { __type: "repeat", delay: 60_000, state: { cursor: 1 } },
      logs: [],
    });

    const job = await queues.nodes.process.rapid.plan({
      launch: launch._id,
      node: "echo_node",
    });
    await vi.waitFor(async () => expect(await job.getState()).toBe("delayed"));

    expect((await nodeQueue.getJob(job.id)).attemptsMade).toBe(0);
    await locksReleased(launch._id, ["echo_node"]);

    await job.promote();
    const result = await finished(job);
    await completedPipeline(launch._id);

    expect(result.attemptsMade).toBe(1);
    expect(executeMock.mock.calls[0][2]).toMatchObject({
      run: { job: job.id, attempt: 0, iteration: 0 },
    });
    expect(executeMock.mock.calls[1][2]).toMatchObject({
      state: { cursor: 1 },
      run: { job: job.id, attempt: 0, iteration: 1 },
    });
  });

  it("waits for an unavailable sandbox as a delayed job without spending an attempt", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    executeMock.mockRejectedValueOnce(
      new SandboxUnavailableError("Sandbox unavailable: ECONNRESET")
    );

    const job = await queues.nodes.process.rapid.plan(
      { launch: launch._id, node: "echo_node" },
      { attempts: 2, backoff: { type: "fixed", delay: 100 } }
    );
    await vi.waitFor(async () => expect(await job.getState()).toBe("delayed"));

    const delayed = await nodeQueue.getJob(job.id);
    expect(delayed.attemptsMade).toBe(0);
    expect(delayed.data).toMatchObject({ sandboxWaits: 1 });
    // the lock is released after the job was delayed
    await vi.waitFor(async () =>
      expect(await liveState.isProcessing(launch._id, "echo_node")).toBe(false)
    );

    await job.promote();
    const result = await finished(job);
    await completedPipeline(launch._id);

    expect(result.attemptsMade).toBe(1);
    expect(executeMock).toHaveBeenCalledTimes(3);
  });

  it("leaves a job planned during a repeat to the repeat, so one chain runs", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    executeMock.mockResolvedValueOnce({
      result: { __type: "repeat", delay: 60_000, state: { cursor: 1 } },
      logs: [],
    });
    const echoRuns = () =>
      executeMock.mock.calls.filter(([script]) => script.includes("echo"));
    const repeating = await queues.nodes.process.rapid.plan({
      launch: launch._id,
      node: "echo_node",
    });
    await vi.waitFor(async () =>
      expect(await repeating.getState()).toBe("delayed")
    );

    const extra = await queues.nodes.process.rapid.plan({
      launch: launch._id,
      node: "echo_node",
    });
    const skipped = await finished(extra);
    await repeating.promote();
    const repeated = await finished(repeating);
    await completedPipeline(launch._id);

    expect(skipped.returnvalue).toBe(NodeJobResult.NODE_REPEAT_PENDING);
    expect(repeated.returnvalue).toBe(NodeJobResult.NODE_PROCESSED);
    expect(echoRuns()).toHaveLength(2);
    expect(echoRuns()[1][2]).toMatchObject({ state: { cursor: 1 } });
    expect(await nodeQueue.getDelayedCount()).toBe(0);
    expect(await liveState.repeatJob(launch._id, "echo_node")).toBeNull();
  });
});

describe("node execution records", () => {
  function echoExecutions() {
    return executionsMock.mock.calls
      .map(([record]) => record)
      .filter((record) => record.node === "echo_node");
  }

  async function planEcho(launch: Launch, options?: object) {
    return queues.nodes.process.rapid.plan(
      { launch: launch._id, node: "echo_node" },
      options
    );
  }

  async function repeatingEcho() {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    executeMock.mockResolvedValueOnce({
      result: { __type: "repeat", delay: 60_000 },
      logs: [],
    });
    const job = await planEcho(launch);
    await vi.waitFor(async () => expect(await job.getState()).toBe("delayed"));
    return { launch, job };
  }

  it("records a repeating node once, from its first invocation to its outcome", async () => {
    const { launch, job } = await repeatingEcho();

    expect(echoExecutions()).toEqual([]);
    expect(
      await redis.hGet(NODE_EXECUTION(launch._id, "echo_node"), "invocations")
    ).toBe("1");

    await job.promote();
    await finished(job);
    await completedPipeline(launch._id);

    const [record, ...others] = echoExecutions();
    expect(others).toEqual([]);
    expect(record).toMatchObject({
      launch: launch._id,
      node: "echo_node",
      execution: "rapid",
      result: "done",
      invocations: 2,
      // a repeat is not a failed attempt
      attempts: 1,
    });
    expect(record.finishedAt.getTime() - record.startedAt.getTime()).toBe(
      record.durationMs
    );
    expect(record.durationMs).toBeGreaterThanOrEqual(record.activeMs);
    expect(await redis.exists(NODE_EXECUTION(launch._id, "echo_node"))).toBe(0);
  });

  it("keeps a retried attempt in the same execution", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    executeMock.mockRejectedValueOnce(new Error("Temporary Deno failure"));

    const job = await planEcho(launch, {
      attempts: 2,
      backoff: { type: "fixed", delay: 100 },
    });
    await finished(job);
    await completedPipeline(launch._id);

    expect(echoExecutions()).toEqual([
      expect.objectContaining({ result: "done", invocations: 2, attempts: 2 }),
    ]);
  });

  it("records the error of the last attempt", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    executeMock.mockRejectedValueOnce(new Error("Permanent Deno failure"));

    const job = await planEcho(launch, { attempts: 1 });
    await vi.waitFor(async () => expect(await job.getState()).toBe("failed"), {
      timeout: 10_000,
      interval: 20,
    });

    await vi.waitFor(() =>
      expect(echoExecutions()).toEqual([
        expect.objectContaining({
          result: "error",
          invocations: 1,
          attempts: 1,
        }),
      ])
    );
    expect(await redis.exists(NODE_EXECUTION(launch._id, "echo_node"))).toBe(0);
  });

  it("records an open execution as interrupted when the launch is interrupted", async () => {
    const { launch, job } = await repeatingEcho();
    const interruptedAt = new Date();
    await liveState.interrupt(launch._id, "user", interruptedAt);

    await job.promote();
    await finished(job);

    expect(echoExecutions()).toEqual([
      expect.objectContaining({
        result: "interrupted",
        invocations: 1,
        finishedAt: interruptedAt,
      }),
    ]);
    expect(executeMock).toHaveBeenCalledOnce();
  });

  it("records an interrupted launch when it is interrupted, without a later node job", async () => {
    const { launch, job } = await repeatingEcho();

    await interrupt(launch._id, "user");

    const interruptedAt = await liveState.interruptedAt(launch._id);
    await vi.waitFor(() =>
      expect(echoExecutions()).toEqual([
        expect.objectContaining({
          result: "interrupted",
          invocations: 1,
          finishedAt: interruptedAt,
        }),
      ])
    );
    await vi.waitFor(() =>
      expect(launchRunsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          launch: launch._id,
          status: "interrupted",
          finishedAt: interruptedAt,
        })
      )
    );
    expect(await job.getState()).toBe("delayed");

    await job.promote();
    await finished(job);

    expect(echoExecutions()).toHaveLength(1);
    expect(executeMock).toHaveBeenCalledOnce();
  });
});

describe("scope concurrency", () => {
  it("runs one pipeline at a time within a scope and starts the next as one ends", async () => {
    const source = pipelineLaunch();
    source.scope.activated = true;
    let release: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    executeMock.mockImplementationOnce(async () => {
      await gate;
      return nextResult(expectedOutput);
    });
    try {
      const first = await run(source);
      await vi.waitFor(() => expect(executeMock).toHaveBeenCalledOnce());

      const second = await run(source);
      let delayed: Job;
      await vi.waitFor(async () => {
        delayed = (await launchQueue.getDelayed()).find(
          (job) => job.data.launch === second._id
        );
        expect(delayed).toBeDefined();
      });

      expect(executeMock).toHaveBeenCalledOnce();
      expect(await liveState.isProcessing(first._id, "echo_node")).toBe(true);

      expect(delayed.id).toBe(`run-${second._id}`);
      release();
      await completedPipeline(first._id);
      const freed = Date.now();
      // the first one's leaving wakes the second, which would otherwise look
      // again only after a minute (ADR 0031)
      await completedPipeline(second._id);

      const { startedAt } = await liveState.get(second._id);
      expect(startedAt.getTime() - freed).toBeLessThan(2000);
      expect(executeMock).toHaveBeenCalledTimes(4);
      await scopeLeft(source.scope.id);
    } finally {
      release();
    }
  });

  it("starts a waiting launch once a newer launch raises the scope's limit", async () => {
    const source = pipelineLaunch();
    source.scope.activated = true;
    const raised = pipelineLaunch();
    raised.scope = { ...source.scope, maxConcurrent: 2 };
    let release: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    executeMock.mockImplementationOnce(async () => {
      await gate;
      return nextResult(expectedOutput);
    });
    try {
      const first = await run(source);
      await vi.waitFor(() => expect(executeMock).toHaveBeenCalledOnce());
      const second = await run(source);
      await vi.waitFor(async () => {
        const delayed = await launchQueue.getDelayed();
        expect(delayed.map((job) => job.data.launch)).toContain(second._id);
      });

      const raisedAt = Date.now();
      const third = await run(raised);
      // the raise wakes the second, which would otherwise look again only
      // after a minute, while the first still runs (ADR 0032)
      await completedPipeline(second._id);

      expect(await liveState.isProcessing(first._id, "echo_node")).toBe(true);
      const { startedAt } = await liveState.get(second._id);
      expect(startedAt.getTime() - raisedAt).toBeLessThan(2000);
      release();
      await completedPipeline(first._id);
      await completedPipeline(third._id);
      await scopeLeft(source.scope.id);
    } finally {
      release();
    }
  });

  it("delays a launch behind a live launch and resumes when the slot is released", async () => {
    const source = pipelineLaunch();
    source.scope.activated = true;
    // a live launch of the same scope, queued with its heartbeat
    const blocker = `live-${randomUUID()}`;
    await liveState.create(
      Object.assign(pipelineLaunch(), { _id: blocker, scope: source.scope }),
      []
    );

    const launch = await run(source);
    let delayed: Job;
    await vi.waitFor(async () => {
      [delayed] = await launchQueue.getDelayed();
      expect(delayed?.data.launch).toBe(launch._id);
    });

    expect(executeMock).not.toHaveBeenCalled();
    expect(delayed.attemptsMade).toBe(0);
    expect(delayed.failedReason).toBeFalsy();
    const scopeOf = async () =>
      (await liveState.activeScopes()).find(
        ({ scope }) => scope === source.scope.id
      );
    expect(await scopeOf()).toEqual({
      scope: source.scope.id,
      maxConcurrent: source.scope.maxConcurrent,
      waiting: 2,
      launches: [blocker, launch._id],
    });

    await redis.lRem(source.scope.id, 0, blocker);
    await delayed.promote();
    const result = await finished(delayed, launchQueue);
    await completedPipeline(launch._id);

    expect(result.returnvalue).toBe(RunLaunchJobResult.RUN_LAUNCH);
    expect(result.attemptsMade).toBe(1);
    await scopeLeft(source.scope.id);
    await vi.waitFor(async () => {
      expect(await scopeOf()).toBeUndefined();
      expect(
        (await liveState.running()).map(({ launch }) => launch)
      ).not.toContain(launch._id);
    });
  });

  it("reclaims a stale launch's slot using the remaining queue position", async () => {
    const source = pipelineLaunch();
    source.scope.activated = true;
    await redis.rPush(source.scope.id, `dead-${randomUUID()}`);

    const launch = await run(source);
    await vi.waitFor(
      async () => {
        const jobs = await launchQueue.getJobs([
          "active",
          "waiting",
          "delayed",
          "completed",
        ]);
        const job = jobs.find((job) => job.data.launch === launch._id);
        expect(await job?.getState()).toBe("completed");
      },
      { timeout: 2000, interval: 20 }
    );
    await completedPipeline(launch._id);

    await scopeLeft(source.scope.id);
    expect(executeMock).toHaveBeenCalledTimes(2);
  });
});

describe("BullMQ resource lifecycle", () => {
  it("deduplicates an explicit job id and cleans resources after a processing failure", async () => {
    const name = `cleanup-${randomUUID()}`;
    const queue = new Queue(name, { connection });
    const events = new QueueEvents(name, { connection });
    const processJob = vi.fn(async () => {
      throw new Error("Expected worker failure");
    });
    const worker = new Worker(name, processJob, { connection, autorun: false });
    try {
      await events.waitUntilReady();
      const first = await queue.add(
        "test",
        { value: 1 },
        { jobId: "duplicate" }
      );
      const second = await queue.add(
        "test",
        { value: 2 },
        { jobId: "duplicate" }
      );

      const result = first.waitUntilFinished(events, 5000);
      void worker.run();
      await expect(result).rejects.toThrow("Expected worker failure");

      expect(second.id).toBe(first.id);
      expect(processJob).toHaveBeenCalledOnce();
      expect((await queue.getJob(first.id)).data).toEqual({ value: 1 });
      expect(await queue.getFailedCount()).toBe(1);
    } finally {
      await worker.close();
      await events.close();
      await queue.obliterate();
      await queue.close();
    }
    expect(worker.isRunning()).toBe(false);
    expect(await connection.keys(`bull:${name}:*`)).toEqual([]);
  });
});

describe("a node that runs longer than its processing lock lasts", () => {
  const protracted = new Queue("process_protracted_nodes", { connection });

  beforeAll(async () => {
    const { processNode } = await import(
      "jobs/process-node/process-node-handler"
    );
    const { processNodeError } = await import(
      "jobs/process-node/process-node-error"
    );
    queues.nodes.process.protracted.process(processNode, processNodeError);
  });

  afterAll(async () => {
    await protracted.close();
  });

  it("runs once, kept locked by its heartbeat, while a concurrent job waits as one retry", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    source.pipeline.nodes.get("echo_node").execution = NodeExecution.protracted;
    const launch = await run(source);
    const key = NODE_PROCESSING_LOCK(launch._id, "echo_node");
    let finish: () => void;
    const released = new Promise<void>((resolve) => {
      finish = resolve;
    });
    executeMock.mockImplementationOnce(async (_script, _fn, payload) => {
      await released;
      return nextResult((payload as { inputs: unknown }).inputs);
    });
    let owner: string;
    let skipped: Job;
    let heldAfter: string;
    const retryId = () => `${launch._id}-echo_node-retry-${owner}`;
    try {
      await queues.nodes.process.protracted.plan({
        launch: launch._id,
        node: "echo_node",
      });
      await vi.waitFor(() => expect(executeMock).toHaveBeenCalledOnce());
      owner = await redis.get(key);

      const concurrent = await queues.nodes.process.protracted.plan({
        launch: launch._id,
        node: "echo_node",
      });
      skipped = await finished(concurrent, protracted);
      const retry = await protracted.getJob(retryId());
      // past the lock's own NODE_PROCESSING_TIMEOUT (20 s)
      await new Promise((resolve) => setTimeout(resolve, 22_000));
      heldAfter = await redis.get(key);
      await retry.promote();
      await vi.waitFor(
        async () => {
          const again = await protracted.getJob(retryId());
          expect(again.processedOn).toBeGreaterThan(0);
          expect(await again.getState()).toBe("delayed");
        },
        { timeout: 10_000, interval: 20 }
      );
    } finally {
      // the run ends even when a step above failed, and settles before
      // the suite's teardown closes its worker
      finish();
      await vi.waitFor(
        async () => expect(await protracted.getActiveCount()).toBe(0),
        { timeout: 10_000, interval: 20 }
      );
    }
    await completedPipeline(launch._id);
    await (await protracted.getJob(retryId())).promote();
    await vi.waitFor(
      async () => expect(await protracted.getJob(retryId())).toBeUndefined(),
      { timeout: 10_000, interval: 20 }
    );

    expect(owner).toEqual(expect.any(String));
    expect(skipped.returnvalue).toBe(
      NodeJobResult.NODE_IS_PROCESSING_NOW_ALREADY
    );
    expect(heldAfter).toBe(owner);
    // echo_node ran once, then sink_node
    expect(executeMock).toHaveBeenCalledTimes(2);
    expect(await redis.get(key)).toBeNull();
    expect(
      await protracted.getJobCounts("active", "waiting", "delayed")
    ).toMatchObject({ active: 0, waiting: 0, delayed: 0 });
  }, 60_000);
});
