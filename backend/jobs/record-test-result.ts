import type { Job } from "bullmq";
import { createLogger } from "utils/logger";
import { RecordTestResultJob } from "models/jobs/record-test-result-job";
import { recordTestResult } from "packages/tests/test-runs";

export async function recordTestResultJob(
  { launch, status }: RecordTestResultJob,
  job?: Job
) {
  const logger = createLogger("record-test-result", { launch });

  // a result that can't be read fails the case when no attempt is left
  const lastAttempt =
    !!job && job.attemptsMade + 1 >= (job.opts?.attempts ?? 1);
  const result = await recordTestResult(launch, status, { lastAttempt });
  logger.info(`Test result: ${result}`);
}
