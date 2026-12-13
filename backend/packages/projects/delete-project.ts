import mongo from "app/mongo";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { discardProjectDrafts } from "packages/deploy/drafts";

/**
 * Deletes a Project with its Deploy Drafts, assistant chat and comments; its
 * Deploys stay (ADR 0021). Only its owner and admins may (ADR 0012).
 */
export async function deleteProject(currentUser: User, _id: string) {
  await loadProject(currentUser, _id, "remove");

  // Drafts first: a failure leaves the Project to delete again
  await discardProjectDrafts(_id);
  await mongo.projects.deleteOne({ _id });

  // after the Project: a failure leaves orphans for a sweep, never a Project
  // without its chat or comments
  await mongo.chatMessages.deleteMany({ project: _id });
  await mongo.projectComments.deleteMany({ project: _id });
}
