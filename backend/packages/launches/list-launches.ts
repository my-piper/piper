import mongo from "app/mongo";
import { Launch } from "models/launch";
import { User } from "models/user";
import { visibleLaunches } from "packages/access/launches";
import { toModels } from "utils/models";

const PAGE_SIZE = 20;

export type LaunchesQuery = {
  /** Launches of this Project only. */
  project?: string;
  /** Child Launches of this Launch, or `"null"` for top-level Launches. */
  parent?: string;
  /** Launches before this cursor, newest first. */
  cursor?: string;
};

/**
 * A page of the Launches the user may see, newest first, without their
 * environment: it holds the Project's secrets, encrypted.
 */
export async function listLaunches(
  currentUser: User,
  { project, parent, cursor }: LaunchesQuery
): Promise<Launch[]> {
  const documents = await mongo.launches
    .find(
      {
        ...(await visibleLaunches(currentUser)),
        ...(() => (parent !== "null" ? { parent } : { parent: null }))(),
        ...(() => (project ? { "project._id": project } : {}))(),
        ...(() => (cursor ? { cursor: { $lt: cursor } } : {}))(),
      },
      { projection: { environment: 0 } }
    )
    .sort({ launchedAt: -1 })
    .limit(PAGE_SIZE)
    .toArray();
  return toModels(documents, Launch);
}
