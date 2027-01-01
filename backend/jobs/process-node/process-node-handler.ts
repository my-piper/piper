import { Job } from "app/queue";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { nodeJobEnded } from "packages/launches/end-launch";
import { runNode } from "packages/nodes/run-node";
import { socketNotifier } from "./notifier";

/**
 * Runs a job of a Node. Once it has ended, with or without running the Node,
 * it leaves the Launch's planned jobs, and the last one to leave ends the
 * Launch (ADR 0035). A job that throws runs again (a repeat, a retry), or is
 * ended by the queue's failure hook.
 */
export async function processNode(nodeJob: ProcessNodeJob, job: Job) {
  const result = await runNode(nodeJob, job, (launch) =>
    socketNotifier(launch, nodeJob.node)
  );
  await nodeJobEnded(nodeJob.launch, job.id);
  return result;
}
