import mongo from "app/mongo";
import { Launch } from "models/launch";
import { User } from "models/user";
import { loadLaunch, visibleLaunches } from "packages/access/launches";
import { NotFoundError } from "types/errors";
import { toModels } from "utils/models";
import { withUserNames } from "packages/users/user-names";
import { LaunchStatus, LaunchStatusValue } from "models/launch-status";
import { LaunchRunStatus } from "models/launch-run";
import { resolveLaunchStatuses } from "./launch-status";

const PAGE_SIZE = 20;

/**
 * How many unfinished Launches one page of `running` or `stalled` Launches
 * reads at most: a page can come back short once it reached this.
 */
export const UNFINISHED_SCAN_LIMIT = 200;

/** The statuses a Launch keeps once it ended (recordLaunchRun). */
const ENDED: LaunchStatusValue[] = [
  "done",
  "error",
  "interrupted",
] satisfies LaunchRunStatus[];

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
  /** Launches with this status only. */
  status?: LaunchStatusValue;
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

// the Mongo filter of a query, its status aside
async function queryFilter(
  currentUser: User,
  { project, deploy, launchedBy, parent, parentNode }: LaunchesQuery
) {
  return {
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
  };
}

async function readPage(
  filter: object,
  cursor: string | undefined,
  limit: number
): Promise<Launch[]> {
  const documents = await mongo.launches
    .find(
      { ...filter, ...(() => (cursor ? { cursor: { $lt: cursor } } : {}))() },
      { projection: { environment: 0 } }
    )
    .sort({ launchedAt: -1 })
    .limit(limit)
    .toArray();
  return toModels(documents, Launch);
}

/**
 * A page of the Launches the user may see, newest first, without their
 * environment: it holds the Project's secrets, encrypted. A Deploy filter
 * finds only the Launches that recorded their Deploy.
 */
export async function listLaunches(
  currentUser: User,
  query: LaunchesQuery
): Promise<Launch[]> {
  const { status, cursor, limit = PAGE_SIZE } = query;
  if (status === "running" || status === "stalled") {
    const listed = await listUnfinished(currentUser, query);
    return listed.map(({ launch }) => launch);
  }
  const filter = {
    ...(await queryFilter(currentUser, query)),
    ...(status && { status }),
  };
  return await withUserNames(await readPage(filter, cursor, limit));
}

/**
 * A page of the Launches the user may see, as listLaunches gives it, each
 * with its status (resolveLaunchStatuses).
 *
 * A Launch keeps its status once it ended, so the ended ones are filtered
 * in Mongo. Whether an unfinished one runs or is stalled is known only now:
 * those are read page by page and kept when their status matches, until the
 * page is full or UNFINISHED_SCAN_LIMIT of them were read.
 */
export async function listLaunchesWithStatuses(
  currentUser: User,
  query: LaunchesQuery
): Promise<{ launch: Launch; status: LaunchStatus }[]> {
  if (query.status === "running" || query.status === "stalled") {
    return await listUnfinished(currentUser, query);
  }
  const launches = await listLaunches(currentUser, query);
  const statuses = await resolveLaunchStatuses(launches);
  return launches.map((launch) => ({
    launch,
    status: statuses.get(launch._id),
  }));
}

async function listUnfinished(
  currentUser: User,
  query: LaunchesQuery
): Promise<{ launch: Launch; status: LaunchStatus }[]> {
  const { status, limit = PAGE_SIZE } = query;
  const filter = {
    ...(await queryFilter(currentUser, query)),
    status: { $nin: ENDED },
  };
  const found: { launch: Launch; status: LaunchStatus }[] = [];
  let cursor = query.cursor;
  let scanned = 0;
  while (found.length < limit && scanned < UNFINISHED_SCAN_LIMIT) {
    const size = Math.min(limit, UNFINISHED_SCAN_LIMIT - scanned);
    const launches = await readPage(filter, cursor, size);
    const statuses = await resolveLaunchStatuses(launches);
    for (const launch of launches) {
      const resolved = statuses.get(launch._id);
      if (resolved.status === status && found.length < limit) {
        found.push({ launch, status: resolved });
      }
    }
    scanned += launches.length;
    cursor = launches.at(-1)?.cursor;
    if (launches.length < size || !cursor) {
      break;
    }
  }
  const named = await withUserNames(found.map(({ launch }) => launch));
  return found.map(({ status }, i) => ({ launch: named[i], status }));
}
