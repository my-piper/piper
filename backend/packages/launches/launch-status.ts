import mongo from "app/mongo";
import { DataError, NotFoundError } from "types/errors";
import { Launch } from "models/launch";
import { LaunchRunStatus } from "models/launch-run";
import { LaunchStatus } from "models/launch-status";
import { User } from "models/user";
import { loadLaunch, visibleLaunches } from "packages/access/launches";
import { checkLogged } from "utils/roles";
import { liveState } from "./live-state";
import { isStalled } from "./stalled";

/** How many Launches one status request may ask for. */
export const MAX_STATUS_IDS = 100;

type StatusOf = Pick<Launch, "_id" | "launchedAt" | "startedAt"> & {
  /** The status it ended with, as stored on the Launch (recordLaunchRun). */
  status?: LaunchRunStatus;
};

/**
 * The status of each of these Launches at `now` (ms), by Launch, in one read
 * of the live state:
 *
 * 1. the status its run was recorded with (`launch:{id}:run-recorded`), else
 *    the status stored on it, else `interrupted` once it was interrupted.
 *    The stored status wins over every sign of activity: a job that runs
 *    after the Launch was archived writes its active-until again, long after
 *    the record of its run expired;
 * 2. `stalled` for a Launch whose live state expired with no status stored;
 * 3. `stalled` when it gave no sign of activity for LAUNCH_STALLED_GRACE_S
 *    past its active-until (see isStalled), else `running`.
 *
 * It does not check access: the caller loaded the Launches for the user.
 */
export async function resolveLaunchStatuses(
  launches: StatusOf[],
  now = Date.now()
): Promise<Map<string, LaunchStatus>> {
  const activity = await liveState.activity(launches.map(({ _id }) => _id));
  const expired = new Set(
    launches
      .map(({ _id }) => _id)
      .filter((id) => {
        const { recorded, interrupted, activeUntil, live } = activity.get(id);
        return !recorded && !interrupted && activeUntil === null && !live;
      })
  );

  return new Map(
    launches.map(({ _id, launchedAt, startedAt, status: stored }) => {
      const { recorded, interrupted, activeUntil, heartbeat } =
        activity.get(_id);
      const ended = recorded ?? stored ?? (interrupted ? "interrupted" : null);
      if (ended) {
        return [
          _id,
          new LaunchStatus({ _id, status: ended, activeUntil: null }),
        ];
      }
      if (expired.has(_id)) {
        return [
          _id,
          new LaunchStatus({ _id, status: "stalled", activeUntil: null }),
        ];
      }
      const started = startedAt ?? launchedAt;
      const stalled = isStalled(
        {
          activeUntil,
          heartbeat,
          startedAt: started ? new Date(started).getTime() : now,
        },
        now
      );
      return [
        _id,
        new LaunchStatus({
          _id,
          status: stalled ? "stalled" : "running",
          activeUntil: activeUntil === null ? null : new Date(activeUntil),
        }),
      ];
    })
  );
}

/**
 * The status of each of these Launches the user may see, in the order
 * asked; the others are left out, as if missing.
 */
export async function getLaunchStatuses(
  currentUser: User,
  ids: string[]
): Promise<LaunchStatus[]> {
  checkLogged(currentUser);
  ids = [...new Set(ids)];
  if (ids.length > MAX_STATUS_IDS) {
    throw new DataError(`At most ${MAX_STATUS_IDS} launches at once`);
  }
  if (ids.length === 0) {
    return [];
  }

  const projection = {
    _id: 1,
    launchedAt: 1,
    startedAt: 1,
    status: 1,
  } as const;
  const launches = await mongo.launches
    .find<StatusOf>(
      { _id: { $in: ids }, ...(await visibleLaunches(currentUser)) },
      { projection }
    )
    .toArray();
  // the list filter misses Child Launches readable through an ancestor
  const found = new Set(launches.map(({ _id }) => _id));
  for (const _id of ids.filter((id) => !found.has(id))) {
    try {
      launches.push(
        await loadLaunch<StatusOf>(currentUser, _id, "view", projection)
      );
    } catch (e) {
      if (!(e instanceof NotFoundError)) {
        throw e;
      }
    }
  }
  const statuses = await resolveLaunchStatuses(launches);
  return ids.flatMap((id) => (statuses.has(id) ? [statuses.get(id)] : []));
}

/**
 * The status each of these Launches ended with, as stored on it, by Launch;
 * one that has not ended is left out. It does not check access.
 */
export async function storedStatuses(
  launches: string[]
): Promise<Map<string, LaunchRunStatus>> {
  if (launches.length === 0) {
    return new Map();
  }
  const stored = await mongo.launches
    .find<{
      _id: string;
      status?: LaunchRunStatus;
    }>(
      { _id: { $in: launches }, status: { $exists: true } },
      { projection: { _id: 1, status: 1 } }
    )
    .toArray();
  return new Map(stored.map(({ _id, status }) => [_id, status]));
}
