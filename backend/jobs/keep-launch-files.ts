import { createLogger } from "utils/logger";
import { KeepLaunchFilesJob } from "models/jobs/keep-launch-files-job";
import { keepLaunchFiles } from "packages/launches/keep-files";

export async function keepLaunchFilesJob({ launch }: KeepLaunchFilesJob) {
  const logger = createLogger("keep-launch-files", { launch });

  const { kept, gone } = await keepLaunchFiles(launch);
  if (gone > 0) {
    logger.warn(`${gone} files of the failed launch are already gone`);
  }
  logger.info(`${kept} files of the failed launch are kept`);
}
