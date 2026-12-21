// A job as the queue gauges see it, times in epoch milliseconds.
export type QueueJob = {
  // When the job last entered the wait list, as far as BullMQ tells
  // (see `waitingSince`).
  addedAt: number;
  // When a worker started its current attempt; unset while it waits.
  startedAt?: number;
  // The job's timeout in milliseconds; unset or 0 when it has none.
  timeout?: number;
};

// The BullMQ job fields `waitingSince` reads.
export type BullJobTimes = {
  timestamp: number;
  delay?: number;
  processedOn?: number;
};

// When a job last entered the wait list. A new job enters it when added,
// plus the delay it was added with. A job moved back to delayed
// (`moveToDelayed`: a Launch held in its scope, a retry, a repeat, a sandbox
// wait) keeps its `timestamp` and `opts.delay`, and its promotion resets the
// `delay` hash field to 0, so nothing records when it came back. Its
// `processedOn`, the start of the attempt that delayed it, is the closest
// bound: the age reads high by that attempt's run time and its delay (#1032).
export function waitingSince({
  timestamp,
  delay,
  processedOn,
}: BullJobTimes): number {
  return Math.max(timestamp + (delay ?? 0), processedOn ?? 0);
}

// A queue the metrics app reports saturation for. `name` is the BullMQ
// queue name, the same value BullMQ's own metrics carry in their `queue`
// label, so both can be joined in a query. `limiter` is the queue's rate
// limit, shared by all its workers: at most `max` jobs start per `duration`
// milliseconds.
export type InspectedQueue = {
  name: string;
  concurrency: number;
  limiter: { max: number; duration: number };
  activeJobs(): Promise<QueueJob[]>;
  oldestWaitingJob(): Promise<QueueJob | null>;
};

export type QueueGauges = {
  queue: string;
  concurrency: number;
  limiterMax: number;
  limiterDurationSeconds: number;
  activeJobs: number;
  oldestWaitingSeconds: number;
  stuckJobs: number;
};

// An active job is stuck once it has run longer than its timeout.
function isStuck({ startedAt, timeout }: QueueJob, now: number): boolean {
  return !!startedAt && !!timeout && now - startedAt > timeout;
}

// The gauges of one queue at `now`: its configured concurrency and rate
// limit, the jobs
// running now, how long the oldest waiting job has waited (0 when none
// waits) and how many running jobs are past their timeout.
export async function measureQueue(
  queue: InspectedQueue,
  now: number
): Promise<QueueGauges> {
  const [active, oldest] = await Promise.all([
    queue.activeJobs(),
    queue.oldestWaitingJob(),
  ]);

  return {
    queue: queue.name,
    concurrency: queue.concurrency,
    limiterMax: queue.limiter.max,
    limiterDurationSeconds: queue.limiter.duration / 1000,
    activeJobs: active.length,
    oldestWaitingSeconds: oldest ? Math.max(0, now - oldest.addedAt) / 1000 : 0,
    stuckJobs: active.filter((job) => isStuck(job, now)).length,
  };
}
