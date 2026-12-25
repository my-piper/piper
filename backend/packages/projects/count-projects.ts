import mongo from "app/mongo";
import { User } from "models/user";
import { accessibleProjects } from "packages/access/projects";

/** How many Projects the user may open, in and outside groups. */
export async function countProjects(currentUser: User): Promise<number> {
  return await mongo.projects.countDocuments(
    await accessibleProjects(currentUser)
  );
}
