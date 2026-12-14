import { createLogger } from "utils/logger";
import { ArchiveLaunchJob } from "models/jobs/archive-launch-job";
import { archiveLaunch, planArchive } from "packages/launches/archive-launch";

export async function archiveLaunchJob({ launch }: ArchiveLaunchJob) {
  const logger = createLogger("archive-launch", { launch });

  const result = await archiveLaunch(launch);
  if (result === "gone") {
    logger.error("Launch to archive is gone (live state or document)");
    return;
  }
  if (result === "running") {
    // archived as it is now, and again once its Nodes have stopped
    logger.info("Launch is archived while a Node still runs");
    planArchive(launch);
    return;
  }
  logger.info("Launch is archived");
}
