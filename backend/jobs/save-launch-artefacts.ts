import { createLogger } from "utils/logger";
import { SaveNodeArtefactsJob } from "models/jobs/save-node-artefact";
import { liveState } from "packages/launches/live-state";
import { saveNodeArtefacts } from "packages/launches/save-node-artefacts";

export async function saveLaunchArtefacts(job: SaveNodeArtefactsJob) {
  const logger = createLogger("save-launch-artefacts", {
    launch: job.launch,
  });

  logger.info(`Save artefacts for node ${job.node} in launch ${job.launch}`);
  const launch = await liveState.get(job.launch);
  if (!launch) {
    logger.error("Launch is not found");
    return;
  }

  const outputs = await liveState.nodeOutputs(launch._id, job.node);
  if (outputs === null) {
    logger.error("Node outputs not found");
    return;
  }

  await saveNodeArtefacts(launch, job.node, outputs, logger, job.artefacts);
}
