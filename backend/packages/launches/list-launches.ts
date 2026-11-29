import mongo from "app/mongo";
import { User } from "models/user";
import { visibleLaunches } from "packages/access/launches";
import { StoredLaunch } from "./stored-launch";

const PAGE_SIZE = 20;

export type LaunchesQuery = {
  /** Launches of this Project only. */
  project?: string;
  /** Child Launches of this Launch, or `"null"` for top-level Launches. */
  parent?: string;
  /** Launches before this cursor, newest first. */
  cursor?: string;
};

/** A page of the Launches the user may see, newest first, as stored. */
export async function listLaunches(
  currentUser: User,
  { project, parent, cursor }: LaunchesQuery
): Promise<StoredLaunch[]> {
  return await mongo.launches
    .find<StoredLaunch>({
      ...(await visibleLaunches(currentUser)),
      ...(() => (parent !== "null" ? { parent } : { parent: null }))(),
      ...(() => (project ? { "project._id": project } : {}))(),
      ...(() => (cursor ? { cursor: { $lt: cursor } } : {}))(),
    })
    .sort({ launchedAt: -1 })
    .limit(PAGE_SIZE)
    .toArray();
}
