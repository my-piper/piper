import mongo from "app/mongo";
import { ProjectGroupCount } from "models/project";
import { User } from "models/user";
import { accessibleProjects } from "packages/access/projects";
import { toModels } from "utils/models";

/** How many Projects the user may open are in each group, by group name. */
export async function listGroupCounts(
  currentUser: User
): Promise<ProjectGroupCount[]> {
  const groups = await mongo.projects
    .aggregate([
      {
        $match: {
          group: { $nin: [null, ""] },
          ...(await accessibleProjects(currentUser)),
        },
      },
      { $group: { _id: "$group", count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, group: "$_id", count: 1 } },
    ])
    .toArray();

  return toModels(groups, ProjectGroupCount);
}
