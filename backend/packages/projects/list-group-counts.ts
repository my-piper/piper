import mongo from "app/mongo";
import { ProjectGroupCount } from "models/project";
import { User } from "models/user";
import { accessibleProjects } from "packages/access/projects";
import { toModels } from "utils/models";
import { archivedFilter } from "./list-projects";

/**
 * How many Projects the user may open are in each group, by group name;
 * Archived Projects count only with `archived`, as the list shows them
 * (ADR 0042).
 */
export async function listGroupCounts(
  currentUser: User,
  { archived }: { archived?: boolean } = {}
): Promise<ProjectGroupCount[]> {
  const groups = await mongo.projects
    .aggregate([
      {
        $match: {
          group: { $nin: [null, ""] },
          ...archivedFilter(archived),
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
