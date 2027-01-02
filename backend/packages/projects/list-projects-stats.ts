import mongo from "app/mongo";
import { ProjectRunsSummary, StatsPeriod } from "models/project-stats";
import { User } from "models/user";
import { accessibleProjects } from "packages/access/projects";
import { getProjectsRunsSummary, StatsProject } from "./stats";

/**
 * The runs summary of each of the Projects the user may open; the others
 * are left out.
 */
export async function listProjectsStats(
  currentUser: User,
  projects: string[],
  period: StatsPeriod
): Promise<ProjectRunsSummary[]> {
  if (projects.length === 0) {
    return [];
  }

  const visible = await mongo.projects
    .find<StatsProject>(
      {
        _id: { $in: projects },
        ...(await accessibleProjects(currentUser)),
      },
      { projection: { _id: 1, slaSeconds: 1 } }
    )
    .toArray();

  return await getProjectsRunsSummary(visible, period);
}
