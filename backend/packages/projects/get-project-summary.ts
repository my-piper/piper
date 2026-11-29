import mongo from "app/mongo";
import { ProjectSummary } from "models/project";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { toModel } from "utils/models";

/** Counts what belongs to a Project the user may view. */
export async function getProjectSummary(
  currentUser: User,
  _id: string
): Promise<ProjectSummary> {
  await loadProject(currentUser, _id, "view");

  return toModel(
    {
      comments: await mongo.projectComments.countDocuments({ project: _id }),
    },
    ProjectSummary
  );
}
