import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";
import { User } from "models/user";
import { loadLaunch } from "packages/access/launches";

/** Deletes a finished Launch the user may see, with its artefacts. */
export async function deleteLaunch(currentUser: User, _id: string) {
  await loadLaunch(currentUser, _id, "remove");

  const { deletedCount } = await mongo.launches.deleteOne({ _id });
  if (deletedCount <= 0) {
    throw new NotFoundError();
  }
  await mongo.launchArtefacts.deleteMany({ launch: _id });
}
