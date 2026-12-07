import { DefaultJobOptions } from "bullmq";

export type JobsQueueOptions = {
  concurrency?: number;
  timeout?: number;
  limiter?: {
    max: number;
    duration: number;
  };
  defaultJobOptions?: DefaultJobOptions;
  logger?: {
    module: string;
  };
  // whether the queue sends a failed job's error to Sentry; off for a queue
  // whose error handler decides that itself (the node queues)
  reportFailures?: boolean;
};
