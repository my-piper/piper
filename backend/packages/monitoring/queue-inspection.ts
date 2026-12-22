import { processNodeQueues, runLaunchQueue } from "app/queues";
import { Job, JobType, Queue } from "bullmq";
import connection from "app/queue/redis";
import {
  InspectedQueue,
  QueueJob,
  waitingSince,
} from "packages/monitoring/queue-gauges";

function toQueueJob(job: Job): QueueJob {
  // JobsQueue.plan stores the queue's timeout in the job options; BullMQ's
  // types no longer declare it.
  const { delay, timeout } = job.opts as { delay?: number; timeout?: number };
  return {
    addedAt: waitingSince({
      timestamp: job.timestamp,
      delay,
      processedOn: job.processedOn,
    }),
    startedAt: job.processedOn,
    timeout,
  };
}

// One queue, read through its own BullMQ Queue object (JobsQueue doesn't
// expose its jobs) on the queues' connection.
export function inspectQueue(
  name: string,
  concurrency: number,
  limiter: InspectedQueue["limiter"]
): InspectedQueue {
  const bull = new Queue(name, { connection });
  return {
    name,
    concurrency,
    limiter,
    activeJobs: async () =>
      (await bull.getActive()).filter(Boolean).map(toQueueJob),
    oldestWaitingJob: async () => {
      // Ascending order puts the oldest waiting job first.
      const [job] = await bull.getWaiting(0, 0);
      return job ? toQueueJob(job) : null;
    },
  };
}

// The four node queues and run_launch.
export function inspectedQueues(): InspectedQueue[] {
  return [...Object.values(processNodeQueues), runLaunchQueue].map(
    ({ name, options }) =>
      inspectQueue(name, options.concurrency, options.limiter)
  );
}

// The states of a job that will still run, or runs now.
const LEFT: JobType[] = [
  "waiting",
  "paused",
  "prioritized",
  "delayed",
  "active",
];

/**
 * The most jobs of one node queue a scrape reads. A normal peak is about 3,000
 * (Dec 2026); past the limit the workers are down or far behind, which the
 * queue alerts tell, and reading on would slow every scrape (#1053).
 */
export const QUEUED_JOBS_LIMIT = 10_000;

/**
 * The Launches that have a job left in one node queue, or null when it holds
 * more than `limit` jobs. The ids of all states are read in one step, so a job
 * that moves between them is not missed.
 */
export async function launchesInQueue(
  bull: Queue,
  limit = QUEUED_JOBS_LIMIT
): Promise<Set<string> | null> {
  // the range holds per state and includes its end: one more than the limit
  const ids = await bull.getRanges(LEFT, 0, limit);
  if (ids.length > limit) {
    return null;
  }
  // only the payload: a job's other fields (stack traces) can be large
  const pipeline = connection.pipeline();
  ids.forEach((id) => pipeline.hget(bull.toKey(id), "data"));
  const replies = await pipeline.exec();
  return new Set(
    replies.flatMap(([error, data]) => {
      if (error) {
        throw error;
      }
      // a job that ended since its id was read may be gone
      return data
        ? [(JSON.parse(data as string) as { launch: string }).launch]
        : [];
    })
  );
}

const nodeQueues = Object.values(processNodeQueues).map(
  ({ name }) => new Queue(name, { connection })
);

/** The Launches that have a job left in any node queue (see `QueuedLaunches`). */
export async function queuedLaunches(
  limit = QUEUED_JOBS_LIMIT
): Promise<Set<string> | null> {
  const found = await Promise.all(
    nodeQueues.map((queue) => launchesInQueue(queue, limit))
  );
  return found.some((launches) => launches === null)
    ? null
    : new Set(found.flatMap((launches) => [...launches]));
}
