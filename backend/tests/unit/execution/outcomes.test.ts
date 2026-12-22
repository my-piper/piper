import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { nodeExecutionFixture } from "../../helpers/node-execution";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { pipelineFixture } from "../../fixtures/pipeline";
import { DelayedError } from "bullmq";
import { DEPLOY } from "consts/redis";
import { createLogger } from "utils/logger";
import type { Job } from "app/queue";
import { toInstance } from "utils/transform";
import { FatalError, MemoryLimitError, TimeoutError } from "types/errors";
import {
  applyFailure,
  applyOutcome,
  NodeRun,
} from "packages/nodes/apply-outcome";
import { NodeOutcome, toOutcome } from "packages/nodes/outcome";
import { recordLaunchInterrupted } from "jobs/record-launch-interrupted";
import { RecordLaunchInterruptedJob } from "models/jobs/record-launch-interrupted-job";
import { RunScope } from "models/run-scope";
import { interrupt } from "packages/launches/launching";
import { recordLaunchRun } from "packages/launches/run-metrics";
import { leaveScope } from "packages/launches/scope";
import { ChildLaunchRequest, NextNode, NodeJobResult } from "types/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const NOW = EXECUTION_TIME.getTime();
const JSON_RESULT = JSON.stringify({ enabled: false, count: 0 }, null, "  ");

let context: ReturnType<typeof nodeExecutionFixture>;

const logger = createLogger("outcomes-test");
const notify = { node: vi.fn(), pipeline: vi.fn(), user: vi.fn() };

function nodeRun(): NodeRun {
  return {
    launch: context.launch,
    node: "echo_node",
    job: context.job as unknown as Job,
    owner: "run-test",
    attempt: 0,
    startedAt: new Date(NOW - 250),
    dueAt: NOW - 1250,
    finishedAt: NOW,
  };
}

function next(result: object = {}): NodeOutcome {
  return {
    type: "next",
    next: toInstance(
      { outputs: { result: { enabled: false, count: 0 } }, ...result },
      NextNode
    ),
  };
}

function childLaunch(): NodeOutcome {
  return {
    type: "launch",
    launches: [
      toInstance(
        { key: "summary", deploy: { prefix: "user-test", slug: "child" } },
        ChildLaunchRequest
      ),
    ],
    delay: 3000,
  };
}

// what applying an outcome returned or threw; the run holds the Node's
// processing lock meanwhile, as in its job
async function apply(outcome: NodeOutcome) {
  const { _id } = context.launch;
  await liveState.nodeStarted(_id, "echo_node", "run-test");
  try {
    return await applyOutcome(nodeRun(), outcome, { logger, notify }).then(
      (result) => ({ result }),
      (error: unknown) => ({ error })
    );
  } finally {
    await liveState.nodeStopped(_id, "echo_node", "run-test");
  }
}

// applies a failed attempt of echo_node's job
async function fail(error: Error) {
  await applyFailure(
    {
      launch: context.launch,
      node: "echo_node",
      job: context.job as unknown as Job,
      owner: null,
    },
    error,
    { logger, notify }
  );
}

// the Node jobs planned, by queue
function planned() {
  return Object.fromEntries(
    (["rapid", "regular", "deferred", "protracted"] as const)
      .map((queue) => [queue, doubles.plans[queue].mock.calls] as const)
      .filter(([, calls]) => calls.length > 0)
  );
}

function sentResults(stream: "nodeRuns" | "launchRuns") {
  return doubles.metrics[stream].mock.calls.map(
    ([row]) =>
      (row as { result?: string; status?: string }).result ?? row.status
  );
}

async function echoState() {
  const { _id } = context.launch;
  return {
    status: await liveState.status(_id, "echo_node"),
    processed: await liveState.isProcessed(_id, "echo_node"),
    state: await liveState.state(_id, "echo_node"),
    progress: await liveState.progress(_id, "echo_node"),
    dueAt: await liveState.dueAt(_id, "echo_node", "job-test"),
    finished: await liveState.isFinished(context.launch),
  };
}

// the run marked the node running
const unchanged = {
  status: { state: "running" },
  processed: false,
  state: null,
  progress: null,
  dueAt: null,
  finished: false,
};

beforeEach(async () => {
  resetExecutionDoubles();
  for (const mock of Object.values(notify)) {
    mock.mockReset();
  }
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  context = nodeExecutionFixture();
  await context.store();
  const deploy = {
    _id: "deploy-child",
    prefix: "user-test",
    slug: "child",
    project: { _id: "project-child", title: "Child project" },
    pipeline: pipelineFixture(),
  };
  doubles.redis.get.mockImplementation(async (key: string) =>
    key === DEPLOY("child", "user-test") ? JSON.stringify(deploy) : null
  );
});

describe("applying a Node's outcome", () => {
  it.each([
    {
      name: "next completes the node, plans the next one and finishes the launch",
      outcome: next(),
      returned: { result: NodeJobResult.NODE_PROCESSED },
      state: {
        ...unchanged,
        status: { state: "done" },
        processed: true,
        finished: true,
      },
      plans: {
        regular: [
          [
            { launch: "launch-test", node: "sink_node" },
            { delay: 1000, jobId: expect.stringMatching(/^node-/) },
          ],
        ],
      },
      delayedTo: null,
      children: 0,
      nodeRuns: ["done"],
      launchRuns: ["done"],
    },
    {
      name: "a looping next completes the node without locking it",
      outcome: next({
        behavior: "loop",
        outputs: undefined,
        kicks: ["sink_node"],
      }),
      returned: { result: NodeJobResult.NODE_PROCESSED },
      state: { ...unchanged, status: { state: "done" } },
      plans: {
        regular: [
          [
            { launch: "launch-test", node: "sink_node" },
            { delay: 1000, jobId: expect.stringMatching(/^node-/) },
          ],
        ],
      },
      delayedTo: null,
      children: 0,
      nodeRuns: ["done"],
      launchRuns: [],
    },
    {
      name: "repeat keeps state and progress and delays the job",
      outcome: {
        type: "repeat",
        delay: 2500,
        state: { page: 2 },
        progress: { total: 10, processed: 2 },
      },
      returned: { error: expect.any(DelayedError) },
      state: {
        ...unchanged,
        state: { page: 2 },
        progress: { total: 10, processed: 2 },
        dueAt: NOW + 2500,
      },
      plans: {},
      delayedTo: NOW + 2500,
      children: 0,
      nodeRuns: ["repeat"],
      launchRuns: [],
    },
    {
      name: "repeat without a delay runs again after a second",
      outcome: { type: "repeat" },
      returned: { error: expect.any(DelayedError) },
      state: { ...unchanged, dueAt: NOW + 1000 },
      plans: {},
      delayedTo: NOW + 1000,
      children: 0,
      nodeRuns: ["repeat"],
      launchRuns: [],
    },
    {
      name: "launch starts the Child Launches and delays the job",
      outcome: childLaunch(),
      returned: { error: expect.any(DelayedError) },
      state: { ...unchanged, dueAt: NOW + 3000 },
      // the child's start node
      plans: {
        rapid: [
          [
            { launch: expect.any(String), node: "echo_node" },
            { jobId: expect.stringMatching(/^node-/) },
          ],
        ],
      },
      delayedTo: NOW + 3000,
      children: 1,
      nodeRuns: ["repeat"],
      launchRuns: [],
    },
    {
      name: "a timeout error fails the run",
      outcome: { type: "error", error: new TimeoutError("too slow") },
      returned: { error: expect.any(TimeoutError) },
      state: unchanged,
      plans: {},
      delayedTo: null,
      children: 0,
      nodeRuns: ["timeout"],
      launchRuns: [],
    },
    {
      name: "a memory error fails the run",
      outcome: { type: "error", error: new MemoryLimitError("too big") },
      returned: { error: expect.any(MemoryLimitError) },
      state: unchanged,
      plans: {},
      delayedTo: null,
      children: 0,
      nodeRuns: ["memory"],
      launchRuns: [],
    },
    {
      name: "any other error fails the run",
      outcome: { type: "error", error: new Error("broken") },
      returned: { error: new Error("broken") },
      state: unchanged,
      plans: {},
      delayedTo: null,
      children: 0,
      nodeRuns: ["error"],
      launchRuns: [],
    },
  ] satisfies {
    name: string;
    outcome: NodeOutcome;
    returned: object;
    state: object;
    plans: object;
    delayedTo: number | null;
    children: number;
    nodeRuns: string[];
    launchRuns: string[];
  }[])(
    "$name",
    async ({
      outcome,
      returned,
      state,
      plans,
      delayedTo,
      children,
      nodeRuns,
      launchRuns,
    }) => {
      const applied = await apply(outcome);

      expect(applied).toEqual(returned);
      expect(await echoState()).toEqual(state);
      expect(planned()).toEqual(plans);
      expect(context.job.moveToDelayed.mock.calls).toEqual(
        delayedTo === null ? [] : [[delayedTo]]
      );
      expect(doubles.insertOne).toHaveBeenCalledTimes(children);
      expect(sentResults("nodeRuns")).toEqual(nodeRuns);
      expect(sentResults("launchRuns")).toEqual(launchRuns);
    }
  );

  it("records a failed start of Child Launches as an error run", async () => {
    doubles.redis.get.mockResolvedValue(null);

    const applied = await apply(childLaunch());

    expect(applied).toEqual({ error: expect.any(Error) });
    expect(context.job.moveToDelayed).not.toHaveBeenCalled();
    expect(sentResults("nodeRuns")).toEqual(["error"]);
  });

  it("leaves the scope and tells the user when the launch finishes", async () => {
    await apply(next());

    expect((await liveState.scopeQueue("scope_test", 10)).waiting).toBe(0);
    expect(doubles.metrics.finished).toHaveBeenCalledExactlyOnceWith({
      launch: "launch-test",
      finishedAt: EXECUTION_TIME,
      fromStart: 5,
    });
    expect(notify.user).toHaveBeenCalledWith(
      "pipeline_done",
      expect.objectContaining({ launch: "launch-test" })
    );
    expect(await liveState.output(context.launch, "result")).toBe(JSON_RESULT);
  });
});

describe("applying a failed attempt", () => {
  it.each([
    {
      name: "an error with attempts left retries the node",
      error: new Error("temporary"),
      attemptsMade: 1,
      errors: [],
      dueAt: NOW,
      launchRuns: [],
      removed: false,
    },
    {
      name: "an error on the last attempt fails the launch",
      error: new Error("permanent"),
      attemptsMade: 3,
      errors: ["permanent"],
      dueAt: null,
      launchRuns: ["error"],
      removed: false,
    },
    {
      name: "a fatal error fails the launch at once",
      error: new FatalError("cannot continue"),
      attemptsMade: 0,
      errors: ["cannot continue"],
      dueAt: null,
      launchRuns: ["error"],
      removed: true,
    },
  ])(
    "$name",
    async ({ error, attemptsMade, errors, dueAt, launchRuns, removed }) => {
      context.job.attemptsMade = attemptsMade;

      await applyFailure(
        {
          launch: context.launch,
          node: "echo_node",
          job: context.job as unknown as Job,
          owner: null,
        },
        error,
        { logger, notify }
      );

      const { _id } = context.launch;
      expect(await liveState.status(_id, "echo_node")).toEqual({
        state: "error",
        error: error.message,
      });
      expect(await liveState.errors(_id)).toEqual(errors);
      expect(await liveState.dueAt(_id, "echo_node", "job-test")).toBe(dueAt);
      expect(doubles.plans.errors).toHaveBeenCalledTimes(errors.length);
      expect(sentResults("launchRuns")).toEqual(launchRuns);
      expect(context.job.remove).toHaveBeenCalledTimes(removed ? 1 : 0);
      expect(notify.node).toHaveBeenCalledExactlyOnceWith(
        "echo_node",
        "node_error"
      );
    }
  );

  it.each([
    { name: "a fatal error", error: new FatalError("fatal"), attemptsMade: 0 },
    {
      name: "the last attempt",
      error: new Error("permanent"),
      attemptsMade: 3,
    },
  ])(
    "stops the launch and frees its place in the scope on $name",
    async ({ error, attemptsMade }) => {
      context.job.attemptsMade = attemptsMade;

      await fail(error);
      await recordLaunchInterrupted(
        toInstance({ launch: "launch-test" }, RecordLaunchInterruptedJob)
      );
      const sibling = await context.run();

      expect(await liveState.interruptedAt("launch-test")).toEqual(
        EXECUTION_TIME
      );
      expect((await liveState.scopeQueue("scope_test", 10)).waiting).toBe(0);
      expect(sentResults("launchRuns")).toEqual(["error"]);
      expect(sibling).toBe(NodeJobResult.LAUNCH_INTERRUPTED);
    }
  );

  describe("of a run that released its lock", () => {
    // the failed run released its lock; maybe a later run took it since
    async function failRun1(later: () => Promise<unknown>) {
      const { _id } = context.launch;
      await liveState.nodeStarted(_id, "echo_node", "run-1");
      await liveState.nodeStopped(_id, "echo_node", "run-1");
      await later();
      await applyFailure(
        {
          launch: context.launch,
          node: "echo_node",
          job: context.job as unknown as Job,
          owner: "run-1",
        },
        new FatalError("stale"),
        { logger, notify }
      );
    }

    it("is dropped once a later run completed the node", async () => {
      const { _id } = context.launch;

      await failRun1(async () => {
        await liveState.nodeStarted(_id, "echo_node", "run-2");
        await liveState.nodeCompleted(
          context.launch,
          "echo_node",
          { processed: true },
          "run-2"
        );
        await liveState.nodeStopped(_id, "echo_node", "run-2");
      });

      expect(await liveState.status(_id, "echo_node")).toEqual({
        state: "done",
      });
      expect(await liveState.errors(_id)).toEqual([]);
      expect(await liveState.interruptedAt(_id)).toBeNull();
      expect(doubles.plans.errors).not.toHaveBeenCalled();
      expect(sentResults("launchRuns")).toEqual([]);
      expect(notify.node).not.toHaveBeenCalled();
    });

    it("is recorded when no later run took the node", async () => {
      const { _id } = context.launch;

      await failRun1(async () => null);

      expect(await liveState.status(_id, "echo_node")).toEqual({
        state: "error",
        error: "stale",
      });
      expect(await liveState.errors(_id)).toEqual(["stale"]);
      expect(await liveState.interruptedAt(_id)).toEqual(EXECUTION_TIME);
      expect(notify.node).toHaveBeenCalledExactlyOnceWith(
        "echo_node",
        "node_error"
      );
    });
  });

  it("keeps the launch running while the node retries", async () => {
    context.job.attemptsMade = 1;

    await fail(new Error("temporary"));

    expect(await liveState.interruptedAt("launch-test")).toBeNull();
    expect(doubles.plans.interrupted).not.toHaveBeenCalled();
    expect((await liveState.scopeQueue("scope_test", 10)).waiting).toBe(1);
  });

  it("never fails the node's job when the launch cannot be stopped", async () => {
    context.job.attemptsMade = 3;
    doubles.distinct.mockRejectedValue(new Error("mongo is down"));

    const failed = fail(new Error("permanent"));

    await expect(failed).resolves.toBeUndefined();
    expect(sentResults("launchRuns")).toEqual(["error"]);
    expect((await liveState.scopeQueue("scope_test", 10)).waiting).toBe(0);
  });
});

// a Child Launch of echo_node, finished when it gave its pipeline output
async function storeChild(_id: string, finished: boolean, scope?: string) {
  const child = launchFixture();
  child._id = _id;
  child.scope = scope
    ? toInstance({ id: scope, activated: true, maxConcurrent: 1 }, RunScope)
    : undefined;
  await liveState.create(child, []);
  if (finished) {
    await liveState.nodeCompleted(
      child,
      "echo_node",
      {
        processed: true,
        pipelineOutputs: { result: "done" },
      },
      null
    );
  }
  return child;
}

async function storeChildren() {
  await storeChild("child-running", false);
  await storeChild("child-finished", true);
  await liveState.setChildren("launch-test", "echo_node", {
    running: "child-running",
    finished: "child-finished",
  });
}

async function interrupted() {
  return {
    running: await liveState.interruptedAt("child-running"),
    finished: await liveState.interruptedAt("child-finished"),
    recorded: doubles.plans.interrupted.mock.calls,
  };
}

// why each of these Launches was interrupted
async function causes(...launches: string[]) {
  return await Promise.all(
    launches.map((launch) => liveState.interruptCause(launch))
  );
}

const runningInterrupted = {
  running: EXECUTION_TIME,
  finished: null,
  recorded: [[{ launch: "child-running" }]],
};

describe("Child Launches a Node leaves running", () => {
  it("are interrupted when the node completes; a finished one is left", async () => {
    await storeChildren();

    await apply(next());

    expect(await interrupted()).toEqual(runningInterrupted);
    expect(await liveState.interruptCause("child-running")).toBe(
      "caller_ended"
    );
  });

  it("are interrupted with the launch when the node fails for good", async () => {
    await storeChildren();
    doubles.distinct.mockImplementation(async (_, { parent }) =>
      parent === "launch-test" ? ["child-running", "child-finished"] : []
    );
    context.job.attemptsMade = 3;

    await fail(new Error("permanent"));

    expect(await interrupted()).toEqual({
      running: EXECUTION_TIME,
      finished: EXECUTION_TIME,
      recorded: [
        [{ launch: "launch-test" }],
        [{ launch: "child-running" }],
        [{ launch: "child-finished" }],
      ],
    });
    expect(await causes("launch-test", "child-running")).toEqual([
      "failed",
      "parent_failed",
    ]);
  });

  it("are interrupted after they failed, so their remaining nodes stop", async () => {
    await storeChild("child-failed", false);
    await liveState.nodeFailed(
      "child-failed",
      "echo_node",
      "broken",
      { outcome: "exhausted" },
      null
    );
    await liveState.setChildren("launch-test", "echo_node", {
      failed: "child-failed",
    });

    await apply(next());

    expect(await liveState.interruptedAt("child-failed")).toEqual(
      EXECUTION_TIME
    );
    expect(doubles.plans.interrupted.mock.calls).toEqual([
      [{ launch: "child-failed" }],
    ]);
  });

  it("never fail the node's job when they cannot be interrupted", async () => {
    await storeChildren();
    doubles.distinct.mockRejectedValue(new Error("mongo is down"));

    const applied = await apply(next());

    expect(applied).toEqual({ result: NodeJobResult.NODE_PROCESSED });
    expect(sentResults("launchRuns")).toEqual(["done"]);
    expect(await interrupted()).toEqual(runningInterrupted);
  });

  it("leave their concurrency scope when interrupted", async () => {
    await storeChild("child-scoped", false, "scope-child");
    await liveState.setChildren("launch-test", "echo_node", {
      scoped: "child-scoped",
    });

    await apply(next());

    expect(await liveState.interruptedAt("child-scoped")).toEqual(
      EXECUTION_TIME
    );
    expect((await liveState.scopeQueue("scope-child", 10)).waiting).toBe(0);
  });

  it("keep running while the node repeats or retries", async () => {
    await storeChildren();
    context.job.attemptsMade = 1;

    await apply({ type: "repeat" });
    await applyFailure(
      {
        launch: context.launch,
        node: "echo_node",
        job: context.job as unknown as Job,
        owner: null,
      },
      new Error("temporary"),
      { logger, notify }
    );

    expect(await interrupted()).toEqual({
      running: null,
      finished: null,
      recorded: [],
    });
  });
});

describe("interrupting a Launch", () => {
  it("tells the launch room about each node it stopped", async () => {
    const { _id } = context.launch;
    await liveState.nodeStarted(_id, "echo_node", "run-1");

    await interrupt(_id, "user");

    expect(await liveState.status(_id, "echo_node")).toEqual({
      state: "stopped",
    });
    expect(doubles.notify).toHaveBeenCalledExactlyOnceWith(
      `launch:${_id}`,
      "node_stopped",
      expect.objectContaining({ launch: _id, node: "echo_node" })
    );
  });

  it("tells the launch room even when the launch has notifications off", async () => {
    const { _id } = context.launch;
    context.launch.options.notify = false;
    await context.store();
    await liveState.nodeStarted(_id, "echo_node", "run-1");

    await interrupt(_id, "user");

    expect(doubles.notify).toHaveBeenCalledExactlyOnceWith(
      `launch:${_id}`,
      "node_stopped",
      expect.objectContaining({ launch: _id, node: "echo_node" })
    );
  });

  it("stops the running nodes of its child launches", async () => {
    await storeChild("child-running", false);
    await liveState.nodeStarted("child-running", "echo_node", "run-1");
    doubles.distinct.mockResolvedValueOnce(["child-running"]);

    await interrupt(context.launch._id, "user");

    expect(await liveState.status("child-running", "echo_node")).toEqual({
      state: "stopped",
    });
  });

  it.each([
    { cause: "user" as const, child: "parent_interrupted" },
    { cause: "agent" as const, child: "parent_interrupted" },
    { cause: "caller_ended" as const, child: "parent_interrupted" },
    { cause: "failed" as const, child: "parent_failed" },
    { cause: "outputs_awaited" as const, child: "parent_finished" },
  ])(
    "interrupted by $cause tells its child launches $child",
    async ({ cause, child }) => {
      await storeChild("child-running", false);
      await storeChild("grandchild", false);
      doubles.distinct.mockImplementation(async (_, { parent }) => {
        const children: Record<string, string[]> = {
          "launch-test": ["child-running"],
          "child-running": ["grandchild"],
        };
        return children[parent] ?? [];
      });

      await interrupt(context.launch._id, cause);

      // a grandchild's own parent was interrupted, whatever stopped the top
      expect(
        await causes("launch-test", "child-running", "grandchild")
      ).toEqual([cause, child, "parent_interrupted"]);
    }
  );

  it("keeps the first cause of a launch and of its child launches", async () => {
    await storeChild("child-running", false);
    doubles.distinct.mockImplementation(async (_, { parent }) =>
      parent === "launch-test" ? ["child-running"] : []
    );
    await interrupt("child-running", "caller_ended");
    await interrupt(context.launch._id, "failed");

    await interrupt(context.launch._id, "user");

    expect(await causes("launch-test", "child-running")).toEqual([
      "failed",
      "caller_ended",
    ]);
  });

  it("records the interrupted run with its cause", async () => {
    await interrupt(context.launch._id, "agent");

    await recordLaunchInterrupted(
      toInstance({ launch: "launch-test" }, RecordLaunchInterruptedJob)
    );

    expect(doubles.metrics.launchRuns).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        status: "interrupted",
        interruptCause: "agent",
      })
    );
    expect(doubles.updateOne).toHaveBeenCalledWith(
      { _id: "launch-test", status: { $exists: false } },
      { $set: { status: "interrupted", interruptCause: "agent" } }
    );
  });

  it("keeps the done run of a finished child", async () => {
    const child = await storeChild("child-finished", true, "scope-child");
    await recordLaunchRun(child, "done");
    await leaveScope(child);

    await interrupt("child-finished", "user");
    await recordLaunchInterrupted(
      toInstance({ launch: "child-finished" }, RecordLaunchInterruptedJob)
    );

    expect(sentResults("launchRuns")).toEqual(["done"]);
    expect((await liveState.scopeQueue("scope-child", 10)).waiting).toBe(0);
  });
});

describe("a run's result as an outcome", () => {
  it.each([
    {
      result: { __type: "repeat", delay: 5, state: { page: 1 } },
      outcome: { type: "repeat", delay: 5, state: { page: 1 } },
    },
    {
      result: { __type: "repeat", progress: { total: 2, processed: 1 } },
      outcome: {
        type: "repeat",
        delay: undefined,
        progress: { total: 2, processed: 1 },
      },
    },
    {
      result: {
        __type: "launch",
        launches: [{ key: "a", deploy: { slug: "child" } }],
      },
      outcome: {
        type: "launch",
        launches: [{ key: "a", deploy: { slug: "child" } }],
        delay: undefined,
      },
    },
    {
      result: { __type: "next", outputs: { result: "x" }, kicks: ["b"] },
      outcome: {
        type: "next",
        next: expect.objectContaining({
          outputs: new Map([["result", "x"]]),
          kicks: ["b"],
          behavior: "normal",
          delay: 1000,
        }),
      },
    },
    {
      result: { __type: "unknown" },
      outcome: {
        type: "error",
        error: new Error(
          'Wrong handler results {"result":{"__type":"unknown"},"logs":[]}'
        ),
      },
    },
    {
      result: null,
      outcome: {
        type: "error",
        error: new Error('Wrong handler results {"result":null,"logs":[]}'),
      },
    },
  ])("reads $result", ({ result, outcome }) => {
    expect(toOutcome(result)).toEqual(outcome);
  });
});
