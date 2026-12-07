import { DelayedError, Job } from "app/queue";
import { minutesToMilliseconds, secondsToMilliseconds } from "date-fns";
import { ProcessNodeJob } from "models/jobs/process-node-job";
import { liveState } from "packages/launches/live-state";
import { SandboxUnavailableError } from "types/errors";
import { Logger } from "utils/logger";
import { mapTo, toPlain } from "utils/transform";
import { appendNodeLogs } from "./node-logs";

/** How long one job waits for the sandbox before the Node fails. */
export const SANDBOX_WAIT_WINDOW = minutesToMilliseconds(10);

const FIRST_WAIT = secondsToMilliseconds(2);
const LONGEST_WAIT = secondsToMilliseconds(30);

/** The `waits`-th wait for the sandbox: 2 s, 4 s, 8 s, … up to 30 s. */
export function sandboxWait(waits: number): number {
  return Math.min(FIRST_WAIT * 2 ** waits, LONGEST_WAIT);
}

/**
 * The sandbox could not run the Node (a restart, a deploy, a slow load): the
 * same job waits and runs the Node again, without using an attempt, for up
 * to SANDBOX_WAIT_WINDOW from the first time it found the sandbox
 * unavailable. Writes a line to the Node's logs and tells the launch room,
 * then delays the job (BullMQ's DelayedError). Returns only when the window
 * has run out: the Node then fails with the error like any other, using an
 * attempt.
 */
export async function waitForSandbox(
  {
    launch,
    node,
    nodeJob,
    job,
  }: { launch: string; node: string; nodeJob: ProcessNodeJob; job: Job },
  error: SandboxUnavailableError,
  {
    logger,
    notify,
  }: {
    logger: Logger;
    notify: (node: string, event: "node_sandbox_unavailable") => void;
  }
): Promise<void> {
  const now = Date.now();
  const since = nodeJob.sandboxUnavailableSince ?? now;
  if (now - since >= SANDBOX_WAIT_WINDOW) {
    logger.warn(`Sandbox unavailable for too long: ${error.message}`);
    return;
  }
  const waits = nodeJob.sandboxWaits ?? 0;
  const wait = sandboxWait(waits);
  const dueAt = now + wait;
  logger.warn(`${error.message}, retrying in ${wait / 1000}s`);

  await job.updateData(
    toPlain(
      mapTo(
        { ...nodeJob, sandboxUnavailableSince: since, sandboxWaits: waits + 1 },
        ProcessNodeJob
      )
    )
  );
  await appendNodeLogs(launch, node, job.attemptsMade, [
    {
      ts: now,
      level: "warn",
      message: `${error.message}, retrying in ${wait / 1000}s`,
    },
  ]);
  // an interrupt meanwhile already told the room the node stopped; the
  // delayed job finds the launch interrupted when it runs again
  if (!(await liveState.interruptedAt(launch))) {
    notify(node, "node_sandbox_unavailable");
  }
  await liveState.planned(launch, dueAt);
  await job.moveToDelayed(dueAt);
  throw new DelayedError();
}

/**
 * A run of the job succeeded, so it reached the sandbox: a later outage,
 * such as during a repeat of the same job, waits again from the start, with
 * a window and a backoff of its own.
 */
export async function sandboxReached(nodeJob: ProcessNodeJob, job: Job) {
  if (
    nodeJob.sandboxUnavailableSince === undefined &&
    nodeJob.sandboxWaits === undefined
  ) {
    return;
  }
  delete nodeJob.sandboxUnavailableSince;
  delete nodeJob.sandboxWaits;
  await job.updateData(toPlain(mapTo({ ...nodeJob }, ProcessNodeJob)));
}
