import mongo from "app/mongo";
import { NotFoundError } from "core-kit/types/errors";

/** Deletes a Team; its Projects become personal again (ADR 0012). */
export async function deleteTeam(_id: string) {
  const { deletedCount } = await mongo.teams.deleteOne({ _id });
  if (deletedCount <= 0) {
    throw new NotFoundError();
  }
  await mongo.projects.updateMany(
    { "team._id": _id },
    { $unset: { team: "" } }
  );
}
