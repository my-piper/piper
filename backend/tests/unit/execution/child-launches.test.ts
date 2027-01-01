import {
  doubles,
  liveState,
  resetExecutionDoubles,
} from "../../helpers/execution-boundaries";
import { nodeExecutionFixture } from "../../helpers/node-execution";
import { EXECUTION_TIME, launchFixture } from "../../fixtures/launch";
import { pipelineFixture } from "../../fixtures/pipeline";
import { DEPLOY } from "consts/redis";
import { toInstance } from "utils/transform";
import { PipelineOutput } from "models/pipeline";
import { DataError, FatalError, UserError } from "types/errors";
import { childFailure } from "packages/launches/child-launches";
import { reportFailure } from "packages/nodes/apply-outcome";
import { DelayedError } from "bullmq";
import { ProjectScope } from "models/project-scope";
import { beforeEach, describe, expect, it, vi } from "vitest";

let context: ReturnType<typeof nodeExecutionFixture>;
// deploys in Redis by key, read by packages/deploy
let deploys: Map<string, string>;

function deployFixture() {
  return {
    _id: "deploy-child",
    prefix: "user-test",
    slug: "child",
    project: { _id: "project-child", title: "Child project" },
    pipeline: pipelineFixture(),
    launchRequest: { inputs: { enabled: true, count: 1, text: "deployed" } },
  };
}

function launchResult(overrides: object = {}) {
  return {
    result: {
      __type: "launch",
      launches: [
        {
          key: "summary",
          deploy: { prefix: "user-test", slug: "child" },
          inputs: { text: "from parent" },
        },
      ],
      delay: 3000,
      ...overrides,
    },
    logs: [],
  };
}

async function startedChild(
  output: string | null,
  change: (child: ReturnType<typeof launchFixture>) => void = () => {}
) {
  const child = launchFixture();
  child._id = "child-1";
  change(child);
  await liveState.create(child, []);
  await liveState.setChildren(context.launch._id, "echo_node", {
    summary: "child-1",
  });
  if (output !== null) {
    await liveState.nodeCompleted(
      child,
      "echo_node",
      {
        processed: true,
        pipelineOutputs: { result: output },
      },
      null
    );
  }
}

async function failedChild() {
  await startedChild(null);
  await liveState.nodeFailed(
    "child-1",
    "echo_node",
    "Upstream API is down",
    { outcome: "exhausted" },
    null
  );
}

function payload() {
  return doubles.execute.mock.calls[0][2] as Record<string, unknown>;
}

function childRequest(key: string, slug = "child") {
  return { key, deploy: { prefix: "user-test", slug } };
}

async function interrupted(launch: string) {
  expect(await liveState.interruptedAt(launch)).toEqual(EXECUTION_TIME);
}

function insertedLaunch() {
  return doubles.insertOne.mock.calls[0][0] as Record<string, unknown>;
}

beforeEach(() => {
  resetExecutionDoubles();
  vi.useFakeTimers();
  vi.setSystemTime(EXECUTION_TIME);
  context = nodeExecutionFixture();
  deploys = new Map([
    [DEPLOY("child", "user-test"), JSON.stringify(deployFixture())],
  ]);
  doubles.redis.get.mockImplementation(
    async (key: string) => deploys.get(key) ?? null
  );
});

describe("child launches", () => {
  it("starts a child launch from a deploy as the parent's user and delays the node", async () => {
    doubles.execute.mockResolvedValue(launchResult());

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    const child = insertedLaunch();
    expect(child).toMatchObject({
      parent: context.launch._id,
      parentNode: "echo_node",
      callers: ["project-test:echo_node"],
      depth: 1,
      launchedBy: { _id: "user-test" },
      project: { _id: "project-child" },
      launchRequest: {
        inputs: { enabled: true, count: 1, text: "from parent" },
      },
    });
    expect(await liveState.children(context.launch._id, "echo_node")).toEqual({
      summary: child["_id"],
    });
    expect(await liveState.exists(child["_id"] as string)).toBe(true);
    expect(context.job.moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      EXECUTION_TIME.getTime() + 3000
    );
  });

  it.each([
    { output: null, expected: { status: "running", outputs: {} } },
    {
      output: '{"answer":42}',
      expected: { status: "finished", outputs: { result: { answer: 42 } } },
    },
  ])(
    "gives the script the child's state ($expected.status)",
    async ({ output, expected }) => {
      await startedChild(output);

      await context.run();

      expect(payload().children).toEqual({
        summary: { launch: "child-1", ...expected },
      });
    }
  );

  it("finishes a child whose pipeline has an output without flows", async () => {
    await startedChild('{"answer":42}', (child) =>
      child.pipeline.outputs.set(
        "unused",
        toInstance({ type: "string" }, PipelineOutput)
      )
    );

    await context.run();

    expect(payload().children).toEqual({
      summary: {
        launch: "child-1",
        status: "finished",
        outputs: { result: { answer: 42 } },
      },
    });
  });

  it("leaves children out of the payload when the node started none", async () => {
    await context.run();

    expect(payload()).not.toHaveProperty("children");
  });

  it("fails the parent node without running its script when a child failed", async () => {
    await failedChild();

    const run = context.run();

    await expect(run).rejects.toBeInstanceOf(FatalError);
    await expect(run).rejects.toThrow(
      "Child launch summary (child-1) failed: Upstream API is down"
    );
    expect(doubles.execute).not.toHaveBeenCalled();
  });

  it.each([
    { name: "an error", user: false },
    { name: "a user error", user: true },
  ])(
    "names the failed child on $name it fails the parent with",
    async ({ user }) => {
      await startedChild(null);
      await liveState.nodeFailed(
        "child-1",
        "echo_node",
        "Upstream API is down",
        { outcome: "fatal", user },
        null
      );

      const error = await context.run().catch((e: Error) => e);

      expect(childFailure(error as Error)).toEqual({
        child: "child-1",
        cause: "Upstream API is down",
      });
    }
  );

  it("fails the parent node with a cause naming no child when its child is gone", async () => {
    await liveState.setChildren(context.launch._id, "echo_node", {
      summary: "child-1",
    });

    const error = await context.run().catch((e: Error) => e);

    expect((error as Error).message).toBe(
      "Child launch summary (child-1) was not started or has expired"
    );
    expect(childFailure(error as Error)).toEqual({
      cause: "A child launch expired",
    });
  });

  it("carries the cause a failed child recorded for its own child", async () => {
    await startedChild(null);
    await liveState.nodeFailed(
      "child-1",
      "echo_node",
      "Child launch nested (grandchild-1) failed: Execution timeout",
      { outcome: "fatal", child: "grandchild-1", cause: "Execution timeout" },
      null
    );

    const error = await context.run().catch((e: Error) => e);

    expect((error as Error).message).toBe(
      "Child launch summary (child-1) failed: Child launch nested (grandchild-1) failed: Execution timeout"
    );
    expect(childFailure(error as Error)).toEqual({
      child: "child-1",
      cause: "Execution timeout",
    });
  });

  it("does not report a failed child to Sentry: the child's own node did", async () => {
    await failedChild();
    const error = (await context.run().catch((e: Error) => e)) as Error;

    reportFailure(context.launch._id, "echo_node", error);

    expect(doubles.captureException).not.toHaveBeenCalled();
  });

  it("does not report a child that failed on its own child to Sentry", async () => {
    await startedChild(null);
    await liveState.nodeFailed(
      "child-1",
      "echo_node",
      "Child launch nested (grandchild-1) was not started or has expired",
      { outcome: "fatal", cause: "A child launch expired" },
      null
    );
    const error = (await context.run().catch((e: Error) => e)) as Error;

    reportFailure(context.launch._id, "echo_node", error);

    expect(doubles.captureException).not.toHaveBeenCalled();
  });

  it("reports a gone child to Sentry under one message, its key and id as extra", async () => {
    await liveState.setChildren(context.launch._id, "echo_node", {
      summary: "child-1",
    });
    const error = (await context.run().catch((e: Error) => e)) as Error;

    reportFailure(context.launch._id, "echo_node", error);

    expect(doubles.captureException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: "ChildLaunchExpiredError",
        message: "A child launch expired",
      }),
      {
        tags: expect.objectContaining({ node: "echo_node" }),
        extra: expect.objectContaining({
          launch: context.launch._id,
          node: "echo_node",
          childKey: "summary",
          childLaunch: "child-1",
        }),
      }
    );
  });

  it("fails the parent node with a user error when its child was blocked by one", async () => {
    await startedChild(null);
    await liveState.nodeFailed(
      "child-1",
      "echo_node",
      "Generated image is blocked: underage",
      { outcome: "fatal", user: true },
      null
    );

    const run = context.run();

    await expect(run).rejects.toBeInstanceOf(UserError);
    await expect(run).rejects.toThrow("Generated image is blocked: underage");
    expect(doubles.execute).not.toHaveBeenCalled();
  });

  it("does not start a second child for a key the node already used", async () => {
    await startedChild(null);
    doubles.execute.mockResolvedValue(launchResult());

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("refuses to start a child deeper than three levels", async () => {
    context.launch.depth = 3;
    doubles.execute.mockResolvedValue(launchResult());

    const run = context.run();

    await expect(run).rejects.toBeInstanceOf(FatalError);
    await expect(run).rejects.toThrow("limited to 3 levels");
    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("fails the node for good on a deploy of an Archived Project", async () => {
    doubles.findArchived.mockReturnValue({
      toArray: async () => [{ _id: "project-child" }],
    });
    doubles.execute.mockResolvedValue(launchResult());

    const run = context.run();

    await expect(run).rejects.toBeInstanceOf(FatalError);
    await expect(run).rejects.toThrow(
      "Deploy child can't be called: its project is archived"
    );
    expect(doubles.findArchived).toHaveBeenCalledWith(
      { _id: { $in: ["project-child"] }, archive: { $ne: null } },
      { projection: { _id: 1 } }
    );
    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("leaves a failed archive read retryable", async () => {
    doubles.findArchived.mockReturnValue({
      toArray: async () => {
        throw new Error("Mongo is down");
      },
    });
    doubles.execute.mockResolvedValue(launchResult());

    const error = await context.run().catch((e: Error) => e);

    expect(error).not.toBeInstanceOf(FatalError);
    expect((error as Error).message).toBe("Mongo is down");
    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("refuses a deploy without pipeline outputs, which could never finish", async () => {
    deploys.set(
      DEPLOY("child", "user-test"),
      JSON.stringify({
        ...deployFixture(),
        pipeline: { ...pipelineFixture(), outputs: undefined },
      })
    );
    doubles.execute.mockResolvedValue(launchResult());

    await expect(context.run()).rejects.toBeInstanceOf(FatalError);

    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("refuses a deploy whose pipeline outputs have no flows", async () => {
    deploys.set(
      DEPLOY("child", "user-test"),
      JSON.stringify({
        ...deployFixture(),
        pipeline: {
          ...pipelineFixture(),
          outputs: { unused: { type: "string" } },
        },
      })
    );
    doubles.execute.mockResolvedValue(launchResult());

    await expect(context.run()).rejects.toThrow(
      "no pipeline outputs fed by a flow"
    );

    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("starts a child awaiting the outputs the request names", async () => {
    doubles.execute.mockResolvedValue(
      launchResult({
        launches: [{ ...childRequest("summary"), outputs: ["result"] }],
      })
    );

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(insertedLaunch()).toMatchObject({ awaitedOutputs: ["result"] });
  });

  it("starts a child awaiting every fed output when the request names none", async () => {
    doubles.execute.mockResolvedValue(launchResult());

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(insertedLaunch()).not.toHaveProperty("awaitedOutputs");
  });

  it.each([
    { outputs: [], error: "must be a non-empty list" },
    { outputs: "result", error: "must be a non-empty list" },
    { outputs: ["missing"], error: "Deploy child has no output missing" },
    {
      outputs: ["result", "unused"],
      error: "No flow feeds output unused of Deploy child",
    },
  ])(
    "refuses awaited outputs a child could never give ($error)",
    async ({ outputs, error }) => {
      const deploy = deployFixture();
      deploy.pipeline.outputs["unused"] = { type: "string" } as never;
      deploys.set(DEPLOY("child", "user-test"), JSON.stringify(deploy));
      doubles.execute.mockResolvedValue(
        launchResult({
          launches: [
            childRequest("first"),
            { ...childRequest("second"), outputs },
          ],
        })
      );

      const run = context.run();

      await expect(run).rejects.toBeInstanceOf(FatalError);
      await expect(run).rejects.toThrow(error);
      expect(doubles.insertOne).not.toHaveBeenCalled();
    }
  );

  it("reports a child finished on the outputs it awaits", async () => {
    await startedChild('{"answer":42}', (child) => {
      child.pipeline.outputs.set(
        "summary",
        toInstance(
          {
            type: "string",
            flows: { summary_flow: { from: "sink_node", output: "summary" } },
          },
          PipelineOutput
        )
      );
      child.awaitedOutputs = ["result"];
    });

    await context.run();

    expect(payload().children).toEqual({
      summary: {
        launch: "child-1",
        status: "finished",
        outputs: { result: { answer: 42 } },
      },
    });
  });

  it("makes a re-planned downstream node forget its children, like its state", async () => {
    await liveState.setChildren(context.launch._id, "sink_node", {
      summary: "child-1",
    });

    await context.run();

    expect(await liveState.children(context.launch._id, "sink_node")).toBe(
      null
    );
  });

  it("interrupts the node's other children when one of them failed", async () => {
    await failedChild();

    await expect(context.run()).rejects.toBeInstanceOf(FatalError);

    await interrupted("child-1");
  });

  it("tells a child interrupted for a failed sibling why", async () => {
    await failedChild();
    await liveState.create(
      Object.assign(launchFixture(), { _id: "child-2" }),
      []
    );
    await liveState.setChildren(context.launch._id, "echo_node", {
      summary: "child-1",
      other: "child-2",
    });

    await expect(context.run()).rejects.toBeInstanceOf(FatalError);

    expect(await liveState.interruptCause("child-2")).toBe("sibling_failed");
  });

  it("checks every requested child before starting any of them", async () => {
    doubles.execute.mockResolvedValue(
      launchResult({
        launches: [childRequest("first"), childRequest("second", "missing")],
      })
    );

    await expect(context.run()).rejects.toBeInstanceOf(DataError);

    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("starts no child when a later request has inputs that aren't an object", async () => {
    doubles.execute.mockResolvedValue(
      launchResult({
        launches: [
          childRequest("first"),
          { ...childRequest("second"), inputs: "not an object" },
        ],
      })
    );

    await expect(context.run()).rejects.toBeInstanceOf(UserError);

    expect(doubles.insertOne).not.toHaveBeenCalled();
    expect(
      await liveState.children(context.launch._id, "echo_node")
    ).toBeNull();
  });

  it("starts no child when a request lacks a required input of a strict Deploy", async () => {
    deploys.set(
      DEPLOY("child", "user-test"),
      JSON.stringify({ ...deployFixture(), strictInputs: true })
    );
    doubles.execute.mockResolvedValue(
      launchResult({ launches: [childRequest("first")] })
    );

    const result = context.run();

    await expect(result).rejects.toBeInstanceOf(UserError);
    await expect(result).rejects.toThrow(
      "Deploy child: Missing required inputs: enabled"
    );
    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("refuses more than ten children per node", async () => {
    doubles.execute.mockResolvedValue(
      launchResult({
        launches: Array.from({ length: 11 }, (_, i) => childRequest(`c${i}`)),
      })
    );

    await expect(context.run()).rejects.toThrow("at most 10 child launches");

    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("refuses a deploy whose Project shares the parent's concurrency scope, which could deadlock", async () => {
    doubles.projectScope.mockImplementation(async (project: string) =>
      project === "project-child"
        ? new ProjectScope({ id: "scope_test", maxConcurrent: 1 })
        : null
    );
    doubles.execute.mockResolvedValue(launchResult());

    await expect(context.run()).rejects.toThrow("concurrency scope");

    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("releases the key and stops the child when starting it failed, so a retry can start it", async () => {
    doubles.insertOne.mockRejectedValue(new Error("Mongo is down"));
    doubles.execute.mockResolvedValue(launchResult());

    await expect(context.run()).rejects.toThrow("Mongo is down");

    const child = insertedLaunch()["_id"] as string;
    await interrupted(child);
    expect(await liveState.interruptCause(child)).toBe("start_failed");
    expect(await liveState.children(context.launch._id, "echo_node")).toEqual(
      {}
    );
  });

  it.each([
    { parent: "user" as const, child: "parent_interrupted" },
    { parent: "failed" as const, child: "parent_failed" },
  ])(
    "interrupts children started while the parent was being interrupted ($parent)",
    async ({ parent, child }) => {
      // the parent is interrupted while its child is being stored
      doubles.insertOne.mockImplementation(() =>
        liveState.interrupt(context.launch._id, parent)
      );
      doubles.execute.mockResolvedValue(launchResult());

      await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

      const started = insertedLaunch()["_id"] as string;
      await interrupted(started);
      expect(await liveState.interruptCause(started)).toBe(child);
    }
  );
});
