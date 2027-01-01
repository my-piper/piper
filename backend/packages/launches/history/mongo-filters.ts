import { ENDED_STATUSES } from "models/launch-run";
import { decodeTime } from "ulid";
import { LaunchesPage, LaunchVisibility } from "./store";

// Launches through a Deploy don't copy the Project owner yet (#393).
export function visibilityFilter(visibleTo: LaunchVisibility): object {
  if (visibleTo === "all") {
    return {};
  }
  const { user, projects } = visibleTo;
  return {
    $or: [
      { "launchedBy._id": user },
      { "project.createdBy._id": user },
      { "project._id": { $in: projects } },
    ],
  };
}

function parentFilter(parent: string | undefined): object {
  switch (parent) {
    case "any":
      return {};
    case undefined:
    case "null":
      return { parent: null };
    case "child":
      return { parent: { $ne: null } };
    default:
      return { parent };
  }
}

// one failure matches every field
function failureFilter({
  node,
  signature,
  kind,
}: LaunchesPage["failure"] = {}): object {
  const failure = {
    ...(node !== undefined && { node }),
    ...(signature !== undefined && { signature }),
    ...(kind === "user" && { kind }),
    ...(kind === "app" && { kind: { $in: ["app", null] } }),
  };
  return Object.keys(failure).length > 0
    ? { failures: { $elemMatch: failure } }
    : {};
}

function statusFilter(status: LaunchesPage["status"]): object {
  if (!status) {
    return {};
  }
  return {
    status: status === "unended" ? { $nin: ENDED_STATUSES } : status,
  };
}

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

/** The Mongo filter of a page, with the bound of its cursor. */
export function pageFilter({
  visibleTo,
  project,
  deploy,
  launchedBy,
  parent,
  parentNode,
  failure,
  since,
  status,
  cursor,
}: LaunchesPage): object {
  const bound = beforeCursor(cursor);
  // the period and the cursor may both bound `launchedAt`
  const launchedAt = {
    ...(since && { $gte: since }),
    ...bound.launchedAt,
  };
  return {
    ...visibilityFilter(visibleTo),
    ...parentFilter(parent),
    ...(parentNode && { parentNode }),
    ...(project && { "project._id": project }),
    ...(deploy && {
      "deploy.prefix": deploy.prefix,
      "deploy.slug": deploy.slug,
    }),
    ...(launchedBy && { "launchedBy._id": launchedBy }),
    ...failureFilter(failure),
    ...statusFilter(status),
    ...bound,
    ...(Object.keys(launchedAt).length > 0 && { launchedAt }),
  };
}
