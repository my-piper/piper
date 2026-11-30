import { processNodeQueues, runLaunchQueue } from "app/queues";
import { Job, Queue } from "bullmq";
import connection from "core-kit/packages/queue/redis";
import { InspectedQueue, QueueJob } from "packages/monitoring/queue-gauges";

function toQueueJob(job: Job): QueueJob {
  // JobsQueue.plan stores the queue's timeout in the job options; BullMQ's
  // types no longer declare it.
  const { delay, timeout } = job.opts as { delay?: number; timeout?: number };
  return {
    addedAt: job.timestamp + (delay ?? 0),
    startedAt: job.processedOn,
    timeout,
  };
}

// The four node queues and run_launch, read through their own BullMQ Queue
// objects (JobsQueue doesn't expose its jobs) on the queues' connection.
export function inspectedQueues(): InspectedQueue[] {
  return [...Object.values(processNodeQueues), runLaunchQueue].map(
    ({ name, options }) => {
      const bull = new Queue(name, { connection });
      return {
        name,
        concurrency: options.concurrency,
        activeJobs: async () =>
          (await bull.getActive()).filter(Boolean).map(toQueueJob),
        oldestWaitingJob: async () => {
          // Ascending order puts the oldest waiting job first.
          const [job] = await bull.getWaiting(0, 0);
          return job ? toQueueJob(job) : null;
        },
      };
    }
  );
}
