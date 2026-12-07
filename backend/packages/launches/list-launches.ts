import mongo from "app/mongo";
import { Launch } from "models/launch";
import { User } from "models/user";
import { loadLaunch, visibleLaunches } from "packages/access/launches";
import { NotFoundError } from "types/errors";
import { toModels } from "utils/models";
import { withUserNames } from "packages/users/user-names";

const PAGE_SIZE = 20;

export type LaunchesQuery = {
  /** Launches of this Project only. */
  project?: string;
  /** Launches of this Deploy only; `prefix` null for an unprefixed one. */
  deploy?: { prefix: string | null; slug: string };
  /** Launches this user started only. */
  launchedBy?: string;
  /**
   * Child Launches of this Launch, `"null"` for top-level Launches or `"any"`
   * for both; unset is top-level only.
   */
  parent?: string;
  /** Child Launches started by this node of their parent only. */
  parentNode?: string;
  /** Launches before this cursor, newest first. */
  cursor?: string;
  /** The page size, PAGE_SIZE by default. */
  limit?: number;
};

// Child Launches of a parent the user may read are readable too (ADR 0001),
// so a list of one parent's children needs no other filter; any other list
// keeps the visibility filter
async function visibleFilter(user: User, parent: string | undefined) {
  if (parent && parent !== "any" && parent !== "null") {
    try {
      await loadLaunch(user, parent, "view");
      return {};
    } catch (e) {
      if (!(e instanceof NotFoundError)) {
        throw e;
      }
    }
  }
  return await visibleLaunches(user);
}

/**
 * A page of the Launches the user may see, newest first, without their
 * environment: it holds the Project's secrets, encrypted. A Deploy filter
 * finds only the Launches that recorded their Deploy.
 */
export async function listLaunches(
  currentUser: User,
  {
    project,
    deploy,
    launchedBy,
    parent,
    parentNode,
    cursor,
    limit = PAGE_SIZE,
  }: LaunchesQuery
): Promise<Launch[]> {
  const documents = await mongo.launches
    .find(
      {
        ...(await visibleFilter(currentUser, parent)),
        ...(() =>
          parent === "any"
            ? {}
            : parent !== "null"
              ? { parent }
              : { parent: null })(),
        ...(() => (parentNode ? { parentNode } : {}))(),
        ...(() => (project ? { "project._id": project } : {}))(),
        ...(() =>
          deploy
            ? { "deploy.prefix": deploy.prefix, "deploy.slug": deploy.slug }
            : {})(),
        ...(() => (launchedBy ? { "launchedBy._id": launchedBy } : {}))(),
        ...(() => (cursor ? { cursor: { $lt: cursor } } : {}))(),
      },
      { projection: { environment: 0 } }
    )
    .sort({ launchedAt: -1 })
    .limit(limit)
    .toArray();
  return await withUserNames(toModels(documents, Launch));
}
