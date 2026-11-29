import mongo from "app/mongo";
import { User } from "models/user";
import { accessibleProjects } from "packages/access/projects";

/** The tags of the Projects the user may open, sorted. */
export async function listAvailableTags(currentUser: User): Promise<string[]> {
  const tags = await mongo.projects.distinct(
    "tags",
    await accessibleProjects(currentUser)
  );

  return (tags as string[]).filter((t) => !!t).sort();
}
