import mongo from "app/mongo";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";

/** Deletes a Project; only its owner and admins may (ADR 0012). */
export async function deleteProject(currentUser: User, _id: string) {
  await loadProject(currentUser, _id, "remove");

  await mongo.projects.deleteOne({ _id });
}
