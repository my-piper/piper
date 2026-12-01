import mongo from "app/mongo";
import { ProjectComment } from "models/project";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { withUserNames } from "packages/users/user-names";
import { toModels } from "utils/models";

const PAGE_SIZE = 20;

/**
 * A page of the comments on a Project the user may view, newest first, with
 * their authors' current names.
 */
export async function listProjectComments(
  currentUser: User,
  project: string,
  cursor?: string
): Promise<ProjectComment[]> {
  await loadProject(currentUser, project, "view");

  const comments = toModels(
    await mongo.projectComments
      .find({ project, ...(cursor ? { _id: { $lt: cursor } } : {}) })
      .sort({ _id: -1 })
      .limit(PAGE_SIZE)
      .toArray(),
    ProjectComment
  );
  return await withUserNames(comments);
}
