import { createLogger } from "utils/logger";
import { ArchiveLaunchJob } from "models/jobs/archive-launch-job";
import { abandonLaunch } from "packages/launches/abandon-launch";
import { archiveLaunch, planArchive } from "packages/launches/archive-launch";
import { planKeepFiles } from "packages/launches/keep-files";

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
  // awaited: a failing plan retries the archive, whose live state still lasts
  if (await planKeepFiles(launch)) {
    logger.info("Files of the failed launch are planned to be kept");
  }
}
