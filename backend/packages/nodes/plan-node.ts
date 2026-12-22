import { randomUUID } from "node:crypto";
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
 * A new id for a job of one of the Launch's Nodes, known before the job is
 * queued, so the Launch can list it first (ADR 0035). Custom ids must not
 * contain ":" (newer BullMQ refuses them), so the Node's id is not in it.
 */
export function nodeJobId(launch: string): string {
  return `node-${launch}-${randomUUID()}`;
}

/**
 * Plans a job of the Node, which joins the Launch's planned jobs until it has
 * ended (ADR 0035). The Launch stays active while the job waits in its queue,
 * until LAUNCH_ACTIVE_WINDOW after it is due; both are written first, so a
 * job never runs before them.
 */
export async function plan(
  id: string,
  node: Node,
  launch: string,
  options: JobsOptions = {},
  run: Pick<ProcessNodeJob, "runJob" | "iteration"> = {}
): Promise<void> {
  const jobId = options.jobId ?? nodeJobId(launch);
  await liveState.planned(launch, Date.now() + (options.delay ?? 0), jobId);
  await processQueue(node).plan(
    { launch, node: id, ...run },
    { ...options, jobId }
  );
}
