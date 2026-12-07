import { queues } from "app/queues";
import { JobsOptions } from "app/queue";
import { NodeExecution } from "enums/node-execution";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { Node } from "models/node";
import { liveState } from "packages/launches/live-state";
import { isDeployNode } from "./deploy-node";

/**
 * The queue a Node's jobs go to. A deploy node only starts and polls its
 * child, so it always goes to the rapid one, whatever its execution says.
 */
export function processQueue(node: Node) {
  if (isDeployNode(node)) {
    return queues.nodes.process.rapid;
  }
  switch (node.execution) {
    case NodeExecution.rapid:
      return queues.nodes.process.rapid;
    case NodeExecution.deferred:
      return queues.nodes.process.deferred;
    case NodeExecution.protracted:
      return queues.nodes.process.protracted;
    case NodeExecution.regular:
    default:
      return queues.nodes.process.regular;
  }
}

/**
 * Plans a job of the Node. The Launch stays active while the job waits in
 * its queue, until LAUNCH_ACTIVE_WINDOW after it is due; it is marked first,
 * so a job never runs before the mark.
 */
export async function plan(
  id: string,
  node: Node,
  launch: string,
  options: JobsOptions = {},
  run: Pick<ProcessNodeJob, "runJob" | "iteration"> = {}
): Promise<void> {
  await liveState.planned(launch, Date.now() + (options.delay ?? 0));
  await processQueue(node).plan({ launch, node: id, ...run }, options);
}
