import { createLogger } from "utils/logger";
import { ArchiveLaunchJob } from "models/jobs/archive-launch-job";
import { archiveLaunch } from "packages/launches/archive-launch";

export async function archiveLaunchJob({ launch }: ArchiveLaunchJob) {
  const logger = createLogger("archive-launch", { launch });

  if (!(await archiveLaunch(launch))) {
    logger.error("Launch to archive is gone (live state or document)");
    return;
  }
  logger.info("Launch is archived");
}
