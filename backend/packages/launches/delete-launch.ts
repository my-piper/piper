import mongo from "app/mongo";
import { ConflictError, NotFoundError } from "types/errors";
import { Launch } from "models/launch";
import { LaunchRunStatus } from "models/launch-run";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";
import { launchHistory } from "./history";
import { resolveLaunchStatuses } from "./launch-status";

/**
 * Deletes a Launch the user may act on, with its artefacts and archived Nodes.
 * A running Launch is refused with a conflict: interrupt it first.
 */
export async function deleteLaunch(currentUser: User, _id: string) {
  const launch = await loadLaunch<
    Pick<Launch, "launchedAt" | "startedAt"> & { status?: LaunchRunStatus }
  >(currentUser, _id, "remove", { launchedAt: 1, startedAt: 1, status: 1 });
  const statuses = await resolveLaunchStatuses([launch]);
  if (statuses.get(_id)?.status === "running") {
    throw new ConflictError("The launch is running: interrupt it first");
  }

  // dependents first: a failure in between leaves the Launch to delete again
  await mongo.launchArtefacts.deleteMany({ launch: _id });
  const removed = await launchHistory.remove([_id]);
  if (removed === 0) {
    throw new NotFoundError();
  }
}
