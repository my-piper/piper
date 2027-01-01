import sentry from "app/sentry";
import { Launch } from "models/launch";
import { User } from "models/user";
import { loadLaunch, visibleLaunches } from "packages/access/launches";
import { ErrorKind, NotFoundError } from "types/errors";
import { toModels } from "utils/models";
import { withUserNames } from "packages/users/user-names";
import { LaunchStatus, LaunchStatusValue } from "models/launch-status";
import { ENDED_STATUSES, LaunchRunStatus } from "models/launch-run";
import { withCallers } from "./callers";
import { finishedSecondsOf } from "./finished-metrics";
import { launchHistory, LaunchesPage, LaunchVisibility } from "./history";
import { resolveLaunchStatuses, StoredOutcome } from "./launch-status";
import { createLogger } from "utils/logger";

const logger = createLogger("list-launches");

const PAGE_SIZE = 20;

/**
 * How many unfinished Launches one page of `running` or `stalled` Launches
 * reads at most: a page can come back short once it reached this.
 */
export const UNFINISHED_SCAN_LIMIT = 200;

const ENDED: LaunchStatusValue[] = ENDED_STATUSES;

export type LaunchesQuery = {
  /** Launches of this Project only. */
  project?: string;
  /** Launches of this Deploy only; `prefix` null for an unprefixed one. */
  deploy?: { prefix: string | null; slug: string };
  /** Launches this user started only. */
  launchedBy?: string;
  /**
   * Child Launches of this Launch, `"null"` for top-level Launches, `"child"`
   * for any Child Launch or `"any"` for both; unset is top-level only.
   */
  parent?: string;
  /** Child Launches started by this node of their parent only. */
  parentNode?: string;
  /** Launches with this status only. */
  status?: LaunchStatusValue;
  /** Launches with a failure of this Node only, "" for one with no Node. */
  failedNode?: string;
  /** Launches with a failure of this Error Signature only (of `failedNode`). */
  signature?: string;
  /**
   * Launches with a failure of this kind only (with `failedNode` and
   * `signature`); a failure stored with no kind is "app", as its group.
   */
  kind?: ErrorKind;
  /** Launches started at or after this time only. */
  since?: Date;
  /** Launches before this cursor, newest first. */
  cursor?: string;
  /** The page size, PAGE_SIZE by default. */
  limit?: number;
};

// Child Launches of a parent the user may read are readable too (ADR 0001),
// so a list of one parent's children needs no other filter; any other list
// keeps the visibility filter
async function visibleIn(
  user: User,
  parent: string | undefined
): Promise<LaunchVisibility> {
  if (parent && !["any", "null", "child"].includes(parent)) {
    try {
      await loadLaunch(user, parent, "view");
      return "all";
    } catch (e) {
      if (!(e instanceof NotFoundError)) {
        throw e;
      }
    }
  }
  return await visibleLaunches(user);
}

// what to read for a query, its status aside
async function pageOf(
  currentUser: User,
  query: LaunchesQuery
): Promise<LaunchesPage> {
  const { failedNode, signature, kind, limit = PAGE_SIZE, ...rest } = query;
  return {
    ...rest,
    visibleTo: await visibleIn(currentUser, query.parent),
    failure: { node: failedNode, signature, kind },
    status: undefined,
    limit,
  };
}

// a page of Launches, with the status each one stored when it ended (and why
// it was interrupted): the Launch model leaves them out, the status
// resolution reads them
async function readPage(
  page: LaunchesPage
): Promise<{ launches: Launch[]; stored: Map<string, StoredOutcome> }> {
  const documents = await launchHistory.list(page);
  return {
    // an input given by its default stays a marker: cards show it as such (#950)
    launches: toModels(documents, Launch),
    stored: new Map(
      documents.flatMap(({ _id, status, interruptCause }) =>
        status ? [[_id, { status, interruptCause }] as const] : []
      )
    ),
  };
}

// the statuses of a page read by readPage
async function statusesOf({
  launches,
  stored,
}: Awaited<ReturnType<typeof readPage>>) {
  return await resolveLaunchStatuses(
    launches.map(({ _id, launchedAt, startedAt }) => ({
      _id,
      launchedAt,
      startedAt,
      ...stored.get(_id),
    }))
  );
}

/**
 * A page of the Launches the user may see, newest first, with only what a
 * list shows of them (LISTED_FIELDS): no pipeline and no environment. A
 * Deploy filter finds only the Launches that recorded their Deploy.
 */
export async function listLaunches(
  currentUser: User,
  query: LaunchesQuery
): Promise<Launch[]> {
  if (isUnfinished(query.status)) {
    const listed = await listUnfinished(currentUser, query);
    return listed.map(({ launch }) => launch);
  }
  const { launches } = await readListed(currentUser, query);
  return await named(currentUser, launches);
}

/** A listed Launch with its status and, once it finished, its duration. */
export type ListedLaunch = {
  launch: Launch;
  status: LaunchStatus;
  /** The seconds from start to finish, once recorded (finishedSecondsOf). */
  fromStart?: number;
};

/**
 * A page of the Launches the user may see, as listLaunches gives it, each
 * with its status (resolveLaunchStatuses) and the duration of each ended one,
 * read for the whole page at once.
 *
 * A Launch keeps its status once it ended, so the ended ones are filtered
 * in Mongo. Whether an unfinished one runs or is stalled is known only now:
 * those are read page by page and kept when their status matches, until the
 * page is full or UNFINISHED_SCAN_LIMIT of them were read.
 */
export async function listLaunchesWithStatuses(
  currentUser: User,
  query: LaunchesQuery
): Promise<ListedLaunch[]> {
  const listed = await (async () => {
    if (isUnfinished(query.status)) {
      return await listUnfinished(currentUser, query);
    }
    const page = await readListed(currentUser, query);
    const statuses = await statusesOf(page);
    const launches = await named(currentUser, page.launches);
    return launches.map((launch) => ({
      launch,
      status: statuses.get(launch._id),
    }));
  })();
  const ended = listed
    .filter(({ status }) => ENDED.includes(status.status))
    .map(({ launch }) => launch);
  const seconds = await durationsOf(ended);
  return listed.map((item) => {
    const fromStart = seconds.get(item.launch._id);
    return fromStart === undefined ? item : { ...item, fromStart };
  });
}

// the durations of these Launches, none when ClickHouse fails: they only
// decorate the page, which is answered without them
async function durationsOf(launches: Launch[]) {
  try {
    return await finishedSecondsOf(launches);
  } catch (e) {
    // only the message: a driver error may carry its connection settings
    logger.error(
      `Durations not read: ${e instanceof Error ? e.message : String(e)}`
    );
    sentry.captureException(e);
    return new Map<string, number>();
  }
}

// the Launches with their users' names and their callers
async function named(currentUser: User, launches: Launch[]) {
  return await withCallers(currentUser, await withUserNames(launches));
}

function isUnfinished(status: LaunchStatusValue | undefined) {
  return status === "running" || status === "stalled";
}

// one page of the query, with no status or an ended one
async function readListed(currentUser: User, query: LaunchesQuery) {
  // "running" and "stalled" are for listUnfinished
  const status = query.status as LaunchRunStatus | undefined;
  return await readPage({ ...(await pageOf(currentUser, query)), status });
}

async function listUnfinished(
  currentUser: User,
  query: LaunchesQuery
): Promise<{ launch: Launch; status: LaunchStatus }[]> {
  const { status } = query;
  const wanted = await pageOf(currentUser, query);
  const { limit } = wanted;
  const found: { launch: Launch; status: LaunchStatus }[] = [];
  let cursor = query.cursor;
  let scanned = 0;
  while (found.length < limit && scanned < UNFINISHED_SCAN_LIMIT) {
    const size = Math.min(limit, UNFINISHED_SCAN_LIMIT - scanned);
    const page = await readPage({
      ...wanted,
      status: "unended",
      cursor,
      limit: size,
    });
    const statuses = await statusesOf(page);
    for (const launch of page.launches) {
      const resolved = statuses.get(launch._id);
      if (resolved.status === status && found.length < limit) {
        found.push({ launch, status: resolved });
      }
    }
    scanned += page.launches.length;
    cursor = page.launches.at(-1)?.cursor;
    if (page.launches.length < size || !cursor) {
      break;
    }
  }
  const launches = await named(
    currentUser,
    found.map(({ launch }) => launch)
  );
  return found.map(({ status }, i) => ({ launch: launches[i], status }));
}
