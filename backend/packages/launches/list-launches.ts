import mongo from "app/mongo";
import sentry from "app/sentry";
import { Launch } from "models/launch";
import { User } from "models/user";
import { loadLaunch, visibleLaunches } from "packages/access/launches";
import { ErrorKind, NotFoundError } from "types/errors";
import { toModels } from "utils/models";
import { withUserNames } from "packages/users/user-names";
import { LaunchStatus, LaunchStatusValue } from "models/launch-status";
import { InterruptCause } from "models/interrupt-cause";
import { ENDED_STATUSES, LaunchRunStatus } from "models/launch-run";
import { decodeTime } from "ulid";
import { withCallers } from "./callers";
import { finishedSecondsOf } from "./finished-metrics";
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
async function visibleFilter(user: User, parent: string | undefined) {
  if (parent && !["any", "null", "child"].includes(parent)) {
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

// the Mongo filter of a query's `parent`
function parentFilter(parent: string | undefined) {
  switch (parent) {
    case "any":
      return {};
    case "null":
      return { parent: null };
    case "child":
      return { parent: { $ne: null } };
    default:
      return { parent };
  }
}

// the Mongo filter of a query's failure: one failure matches every field
function failureFilter({ failedNode, signature, kind }: LaunchesQuery) {
  const failure = {
    ...(failedNode !== undefined && { node: failedNode }),
    ...(signature !== undefined && { signature }),
    ...(kind === "user" && { kind }),
    ...(kind === "app" && { kind: { $in: ["app", null] } }),
  };
  return Object.keys(failure).length > 0
    ? { failures: { $elemMatch: failure } }
    : {};
}

// the Mongo filter of a query, its status aside
async function queryFilter(currentUser: User, query: LaunchesQuery) {
  const { project, deploy, launchedBy, parent, parentNode, since } = query;
  return {
    ...(await visibleFilter(currentUser, parent)),
    ...parentFilter(parent),
    ...(() => (parentNode ? { parentNode } : {}))(),
    ...(() => (project ? { "project._id": project } : {}))(),
    ...(() =>
      deploy
        ? { "deploy.prefix": deploy.prefix, "deploy.slug": deploy.slug }
        : {})(),
    ...(() => (launchedBy ? { "launchedBy._id": launchedBy } : {}))(),
    ...(() => (since ? { launchedAt: { $gte: since } } : {}))(),
    ...failureFilter(query),
  };
}

/**
 * What a page reads of each Launch: what the list's cards, the errors drawer,
 * `list_launches` and the status resolution use. Never the `archived`
 * outputs, the `launchRequest` or the `environment`, which holds the
 * Project's secrets: a finished Launch carries all of them (ADR 0025).
 * Each failure has its Node's title (`nodeTitle`), stored with it by the
 * archive (ADR 0027), so the errors drawer needs no pipeline.
 */
const PAGE_PROJECTION = {
  launchedAt: 1,
  startedAt: 1,
  status: 1,
  interruptCause: 1,
  cursor: 1,
  launchedBy: 1,
  "project._id": 1,
  "project.title": 1,
  "project.createdBy": 1,
  deploy: 1,
  calledVia: 1,
  parent: 1,
  parentNode: 1,
  callers: 1,
  comment: 1,
  errors: 1,
  inputs: 1,
  outputs: 1,
  failures: 1,
};

/**
 * The Mongo filter of the Launches before a cursor. A page is sorted by
 * `launchedAt`, so the cursor bounds it too: a Launch's cursor is a ULID made
 * once its `launchedAt` was set (launching.ts), so every Launch before the
 * cursor was launched at or before the cursor's time. The index range then
 * starts at the cursor instead of at the newest Launch (#939).
 */
export function beforeCursor(cursor: string | undefined): {
  cursor?: { $lt: string };
  launchedAt?: { $lte: Date };
} {
  if (!cursor) {
    return {};
  }
  const time = (() => {
    try {
      return decodeTime(cursor);
    } catch {
      return null;
    }
  })();
  return {
    cursor: { $lt: cursor },
    ...(time !== null && { launchedAt: { $lte: new Date(time) } }),
  };
}

// the filter of a query merged with the bound of its cursor: both may bound
// `launchedAt`
function pageFilter(filter: { launchedAt?: object }, cursor?: string) {
  const bound = beforeCursor(cursor);
  return {
    ...filter,
    ...bound,
    ...(filter.launchedAt &&
      bound.launchedAt && {
        launchedAt: { ...filter.launchedAt, ...bound.launchedAt },
      }),
  };
}

// a page of Launches, with the status each one stored when it ended (and why
// it was interrupted): the Launch model leaves them out, the status
// resolution reads them
async function readPage(
  filter: object,
  cursor: string | undefined,
  limit: number
): Promise<{ launches: Launch[]; stored: Map<string, StoredOutcome> }> {
  const documents = await mongo.launches
    .find<{
      _id: string;
      status?: LaunchRunStatus;
      interruptCause?: InterruptCause;
    }>(pageFilter(filter, cursor), { projection: PAGE_PROJECTION })
    .sort({ launchedAt: -1 })
    .limit(limit)
    .toArray();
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
 * list shows of them (PAGE_PROJECTION): no pipeline and no environment. A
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
  const { status, cursor, limit = PAGE_SIZE } = query;
  const filter = {
    ...(await queryFilter(currentUser, query)),
    ...(status && { status }),
  };
  return await readPage(filter, cursor, limit);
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
    const page = await readPage(filter, cursor, size);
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
