import mongo from "app/mongo";
import { User } from "models/user";
import { accessibleProjects } from "packages/access/projects";
import { archivedFilter } from "./list-projects";

/**
 * How many Projects the user may open, in and outside groups; Archived
 * Projects are not counted (ADR 0042).
 */
export async function countProjects(currentUser: User): Promise<number> {
  return await mongo.projects.countDocuments({
    ...archivedFilter(),
    ...(await accessibleProjects(currentUser)),
  });
}
