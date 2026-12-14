import mongo from "app/mongo";
import { NotFoundError } from "types/errors";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";

/** Deletes a finished Launch the user may see, with its artefacts and archived Nodes. */
export async function deleteLaunch(currentUser: User, _id: string) {
  await loadLaunch(currentUser, _id, "remove");

  // dependents first: a failure in between leaves the Launch to delete again
  await mongo.launchArtefacts.deleteMany({ launch: _id });
  await mongo.launchNodes.deleteMany({ launch: _id });
  const { deletedCount } = await mongo.launches.deleteOne({ _id });
  if (deletedCount <= 0) {
    throw new NotFoundError();
  }
}
