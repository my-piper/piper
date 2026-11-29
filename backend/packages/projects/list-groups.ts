import mongo from "app/mongo";
import { User } from "models/user";
import { accessibleProjects } from "packages/access/projects";

/** The groups (folders) of the Projects the user may open, sorted. */
export async function listGroups(currentUser: User): Promise<string[]> {
  const groups = await mongo.projects.distinct(
    "group",
    await accessibleProjects(currentUser)
  );

  return (groups as string[]).filter((g) => !!g).sort();
}
