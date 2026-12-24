import type { Job } from "bullmq";

/**
 * What a failed queue job adds to its Sentry event. Never its payload, which
 * may hold what a user typed. BullMQ has no job for one it failed as stalled
 * and has removed since.
 */
export function jobScope(
  queue: string,
  job?: Pick<Job, "id" | "attemptsMade" | "opts">
) {
  return {
    tags: { queue },
    extra: job
      ? {
          job_id: job.id,
          attempt: job.attemptsMade,
          max_attempts: job.opts.attempts,
        }
      : {},
  };
}
