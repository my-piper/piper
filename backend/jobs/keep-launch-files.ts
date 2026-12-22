import { createLogger } from "utils/logger";
import { KeepLaunchFilesJob } from "models/jobs/keep-launch-files-job";
import { keepLaunchFiles } from "packages/launches/keep-files";

export async function keepLaunchFilesJob({ launch }: KeepLaunchFilesJob) {
  const logger = createLogger("keep-launch-files", { launch });

  const { kept } = await keepLaunchFiles(launch);
  logger.info(`${kept} files of the failed launch are kept`);
}
