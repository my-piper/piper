import { createLogger } from "utils/logger";
import { RecordLaunchInterruptedJob } from "models/jobs/record-launch-interrupted-job";
import { liveState } from "packages/launches/live-state";
import { interruptedLaunchEnded } from "packages/launches/launch-ended";

// the API server, which interrupts Launches, sends no streams itself
export async function recordLaunchInterrupted({
  launch: id,
}: RecordLaunchInterruptedJob) {
  const logger = createLogger("record-launch-interrupted", { launch: id });

  const [launch, interruptedAt] = await Promise.all([
    liveState.get(id),
    liveState.interruptedAt(id),
  ]);
  if (!launch || !interruptedAt) {
    logger.error("Interrupted launch is not found");
    return;
  }

  logger.info("Record interrupted launch");
  await interruptedLaunchEnded(launch, interruptedAt);
}
