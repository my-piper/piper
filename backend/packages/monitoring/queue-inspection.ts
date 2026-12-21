import { processNodeQueues, runLaunchQueue } from "app/queues";
import { Job, Queue } from "bullmq";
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
