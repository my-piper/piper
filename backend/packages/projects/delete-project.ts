import mongo from "app/mongo";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { discardProjectDrafts } from "packages/deploy/drafts";

/**
 * Deletes a Project with its Deploy Drafts; its Deploys stay (ADR 0020).
 * Only its owner and admins may (ADR 0012).
 */
export async function deleteProject(currentUser: User, _id: string) {
  await loadProject(currentUser, _id, "remove");

  await mongo.projects.deleteOne({ _id });
  await discardProjectDrafts(_id);
}
