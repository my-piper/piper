import mongo from "app/mongo";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";

/** Deletes the assistant chat of a Project the user may edit. */
export async function clearChat(currentUser: User, _id: string) {
  const project = await loadProject(currentUser, _id, "edit", {
    _id: 1,
    title: 1,
    pipeline: 1,
  });

  await mongo.chatMessages.deleteMany({ project: project._id });
}
