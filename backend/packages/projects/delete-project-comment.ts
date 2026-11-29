import mongo from "app/mongo";

/** Deletes a comment on a Project; a missing one is no error. */
export async function deleteProjectComment(project: string, _id: string) {
  await mongo.projectComments.deleteOne({ _id, project });
}
