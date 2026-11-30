// A job as the queue gauges see it, times in epoch milliseconds.
export type QueueJob = {
  // When the job was added, plus the delay it was added with.
  addedAt: number;
  // When a worker started its current attempt; unset while it waits.
  startedAt?: number;
  // The job's timeout in milliseconds; unset or 0 when it has none.
  timeout?: number;
};

// A queue the metrics app reports saturation for. `name` is the BullMQ
// queue name, the same value BullMQ's own metrics carry in their `queue`
// label, so both can be joined in a query.
export type InspectedQueue = {
  name: string;
  concurrency: number;
  activeJobs(): Promise<QueueJob[]>;
  oldestWaitingJob(): Promise<QueueJob | null>;
};

export type QueueGauges = {
  queue: string;
  concurrency: number;
  activeJobs: number;
  oldestWaitingSeconds: number;
  stuckJobs: number;
};

// An active job is stuck once it has run longer than its timeout.
function isStuck({ startedAt, timeout }: QueueJob, now: number): boolean {
  return !!startedAt && !!timeout && now - startedAt > timeout;
}

// The gauges of one queue at `now`: its configured concurrency, the jobs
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
    activeJobs: active.length,
    oldestWaitingSeconds: oldest ? Math.max(0, now - oldest.addedAt) / 1000 : 0,
    stuckJobs: active.filter((job) => isStuck(job, now)).length,
  };
}
