import { DelayedError, Job } from "app/queue";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { Node } from "models/node";
import { liveState } from "packages/launches/live-state";
import { plan } from "./plan-node";

/** How long a job that found its Node running waits before it tries again. */
export const RETRY_DELAY = 10_000;

/**
 * The id of the one retry planned for jobs that found the Node held by the
 * run `holder`. BullMQ adds no job whose id it holds already, so jobs that
 * meet the same run share one retry; a later run gets a retry of its own.
 * Custom ids must not contain ":" (newer BullMQ refuses them).
 */
export function retryJobId(launch: string, node: string, holder: string) {
  return `${launch}-${node}-retry-${holder}`;
}

/**
 * A job of the Node found it running in the run `holder`: the Node runs
 * again RETRY_DELAY later, so the trigger of this job is not lost. Jobs that
 * meet the same run share one retry; the retry itself, finding that run
 * still going, waits again in place (it throws BullMQ's DelayedError, which
 * the queue expects from a processor that delayed its own job). When the
 * Node repeats from this job, it repeats from the retry now. `run` names
 * the unfinished run the retry runs again, so the script keeps its run key;
 * when jobs share one retry, the first to plan it names it.
 */
export async function planRetry(
  { launch, node, id }: { launch: string; node: Node; id: string },
  holder: string,
  job: Job,
  run?: Pick<ProcessNodeJob, "runJob" | "iteration">
): Promise<void> {
  const jobId = retryJobId(launch, id, holder);
  const dueAt = Date.now() + RETRY_DELAY;
  if (job.id === jobId) {
    await liveState.planned(launch, dueAt);
    await job.moveToDelayed(dueAt);
    throw new DelayedError();
  }
  await plan(
    id,
    node,
    launch,
    {
      delay: RETRY_DELAY,
      jobId,
      // a finished retry leaves no id behind that would swallow a later one
      removeOnComplete: true,
      removeOnFail: true,
    },
    run
  );
  // passed on once the retry is planned: until then a retry of this job
  // still runs the Node
  await liveState.passRepeat(launch, id, job.id, jobId);
}
