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
import { FatalError } from "types/errors";
import { DelayedError } from "bullmq";
import { Node, NodeInput, NodeOutput } from "models/node";
import { NodeFlow } from "models/node-flow";
import { plan } from "packages/nodes/plan-node";
import { beforeEach, describe, expect, it, vi } from "vitest";

let context: ReturnType<typeof nodeExecutionFixture>;
// deploys in Redis by key, read by packages/deploy
let deploys: Map<string, string>;

function deployFixture(pipeline: object = pipelineFixture()) {
  return {
    _id: "user-test_child",
    prefix: "user-test",
    slug: "child",
    project: { _id: "project-child", title: "Child project" },
    pipeline,
    launchRequest: { inputs: { enabled: true, count: 1, text: "deployed" } },
  };
}

function runsDeploy() {
  const node = context.launch.pipeline.nodes.get("echo_node");
  node.source = "deploy";
  node.deploy = { prefix: "user-test", slug: "child" };
  node.script = undefined;
  return node;
}

async function startedChild(output: string | null) {
  const child = launchFixture();
  child._id = "child-1";
  await liveState.create(child, []);
  await liveState.setChildren(context.launch._id, "echo_node", {
    deploy: "child-1",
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

describe("deploy nodes", () => {
  it("start their Deploy as a child with the node's inputs, without Deno", async () => {
    runsDeploy();

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(doubles.execute).not.toHaveBeenCalled();
    const child = doubles.insertOne.mock.calls[0][0] as Record<string, unknown>;
    expect(child).toMatchObject({
      parent: context.launch._id,
      project: { _id: "project-child" },
      launchRequest: { inputs: { count: 0 } },
    });
    expect(await liveState.children(context.launch._id, "echo_node")).toEqual({
      deploy: child["_id"],
    });
    expect(context.job.moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      EXECUTION_TIME.getTime() + 3000
    );
  });

  it("await the outputs a flow reads from them", async () => {
    runsDeploy();

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(doubles.insertOne.mock.calls[0][0]).toMatchObject({
      awaitedOutputs: ["result"],
    });
  });

  it("await every fed output of the Deploy when no flow reads theirs", async () => {
    runsDeploy();
    const { pipeline } = context.launch;
    pipeline.flows.clear();
    pipeline.outputs.clear();

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(doubles.insertOne.mock.calls[0][0]).not.toHaveProperty(
      "awaitedOutputs"
    );
  });

  it("leave out an output their Deploy feeds by no flow, finishing on the others", async () => {
    const node = runsDeploy();
    node.outputs.set(
      "unused",
      toInstance({ type: "string", title: "Unused" }, NodeOutput)
    );
    context.launch.pipeline.flows.set(
      "unused_flow",
      toInstance(
        {
          from: "echo_node",
          output: "unused",
          to: "sink_node",
          input: "value",
        },
        NodeFlow
      )
    );
    const pipeline = pipelineFixture();
    pipeline.outputs["unused"] = { type: "string" } as never;
    deploys.set(
      DEPLOY("child", "user-test"),
      JSON.stringify(deployFixture(pipeline))
    );

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(doubles.insertOne.mock.calls[0][0]).toMatchObject({
      awaitedOutputs: ["result"],
    });
  });

  it("await every fed output when their Deploy feeds none of the read ones", async () => {
    const node = runsDeploy();
    node.outputs.set(
      "unused",
      toInstance({ type: "string", title: "Unused" }, NodeOutput)
    );
    const { pipeline } = context.launch;
    pipeline.flows.clear();
    pipeline.outputs.clear();
    pipeline.flows.set(
      "unused_flow",
      toInstance(
        {
          from: "echo_node",
          output: "unused",
          to: "sink_node",
          input: "value",
        },
        NodeFlow
      )
    );
    const deployed = pipelineFixture();
    deployed.outputs["unused"] = { type: "string" } as never;
    deploys.set(
      DEPLOY("child", "user-test"),
      JSON.stringify(deployFixture(deployed))
    );

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(doubles.insertOne.mock.calls[0][0]).not.toHaveProperty(
      "awaitedOutputs"
    );
  });

  it("wait while their child runs", async () => {
    runsDeploy();
    await startedChild(null);

    await expect(context.run()).rejects.toBeInstanceOf(DelayedError);

    expect(doubles.insertOne).not.toHaveBeenCalled();
    expect(context.job.moveToDelayed).toHaveBeenCalledExactlyOnceWith(
      EXECUTION_TIME.getTime() + 3000
    );
  });

  it("pass on the outputs of their finished child", async () => {
    runsDeploy();
    await startedChild('{"answer":42}');

    await context.run();

    expect(doubles.execute).not.toHaveBeenCalled();
    expect(
      await liveState.nodeOutputs(context.launch._id, "echo_node")
    ).toEqual({ result: JSON.stringify({ answer: 42 }, null, "  ") });
  });

  it("fail without retries when the Deploy is gone", async () => {
    runsDeploy();
    deploys.delete(DEPLOY("child", "user-test"));

    const run = context.run();

    await expect(run).rejects.toBeInstanceOf(FatalError);
    await expect(run).rejects.toThrow("Deploy child is not found");
    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("fail without retries when their sockets no longer match the Deploy", async () => {
    const node = runsDeploy();
    node.inputs.set(
      "extra",
      toInstance({ type: "string", title: "Extra" }, NodeInput)
    );
    const pipeline = pipelineFixture();
    pipeline.inputs["topic"] = { type: "string", required: true };
    pipeline.outputs = { summary: { type: "string", flows: {} } } as never;
    deploys.set(
      DEPLOY("child", "user-test"),
      JSON.stringify(deployFixture(pipeline))
    );

    const run = context.run();

    await expect(run).rejects.toBeInstanceOf(FatalError);
    await expect(run).rejects.toThrow(
      "The Node no longer matches Deploy child (input extra is gone, required input topic is missing, output result is gone): refresh it from the Deploy"
    );
    expect(doubles.insertOne).not.toHaveBeenCalled();
  });

  it("are planned on the rapid queue whatever their execution says", async () => {
    const node = toInstance(
      { source: "deploy", execution: "protracted" },
      Node
    );

    await plan("echo_node", node, "launch-1");

    expect(doubles.plans.rapid).toHaveBeenCalledExactlyOnceWith(
      { launch: "launch-1", node: "echo_node" },
      { jobId: expect.stringMatching(/^node-/) }
    );
    expect(doubles.plans.protracted).not.toHaveBeenCalled();
  });
});
