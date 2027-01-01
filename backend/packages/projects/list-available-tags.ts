import mongo from "app/mongo";
import { User } from "models/user";
import { accessibleProjects } from "packages/access/projects";
import { archivedFilter } from "./list-projects";

/**
 * The tags of the Projects the user may open, sorted; those only Archived
 * Projects have are listed only with `archived` (ADR 0042).
 */
export async function listAvailableTags(
  currentUser: User,
  { archived }: { archived?: boolean } = {}
): Promise<string[]> {
  const tags = await mongo.projects.distinct("tags", {
    ...archivedFilter(archived),
    ...(await accessibleProjects(currentUser)),
  });

  return (tags as string[]).filter((t) => !!t).sort();
}
