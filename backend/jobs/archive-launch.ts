import { createLogger } from "utils/logger";
import { ArchiveLaunchJob } from "models/jobs/archive-launch-job";
import { abandonLaunch } from "packages/launches/abandon-launch";
import { archiveLaunch, planArchive } from "packages/launches/archive-launch";

export async function archiveLaunchJob({
  launch,
  abandoned,
}: ArchiveLaunchJob) {
  const logger = createLogger("archive-launch", { launch });

  if (abandoned) {
    // recording its run plans the archive
    if (await abandonLaunch(launch)) {
      logger.info("Abandoned launch is ended");
    }
    return;
  }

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
