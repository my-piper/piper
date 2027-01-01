import mongo from "app/mongo";
import { launchHistory } from "./history";
import { liveState } from "./live-state";

const BATCH = 500;

/**
 * Deletes the Launches launched before a date that can no longer change, with
 * their artefacts and archived Nodes, and answers how many Launches went:
 * those that ended, and those whose live state is gone without an end (they
 * can never end). A Launch still live in Redis stays, however old it is.
 */
export async function clearLaunches(before: Date): Promise<number> {
  const ended = await clear(
    launchHistory.launchedBefore(before, "ended"),
    async (ids) => ids
  );
  const abandoned = await clear(
    launchHistory.launchedBefore(before, "unended"),
    gone
  );
  return ended + abandoned;
}

async function clear(
  launches: AsyncIterable<string>,
  deletable: (ids: string[]) => Promise<string[]>
): Promise<number> {
  let deleted = 0;
  let ids: string[] = [];
  for await (const id of launches) {
    ids.push(id);
    if (ids.length === BATCH) {
      deleted += await remove(await deletable(ids));
      ids = [];
    }
  }
  return deleted + (await remove(await deletable(ids)));
}

// those without live state, as resolveLaunchStatuses tells an expired Launch
async function gone(ids: string[]): Promise<string[]> {
  const activity = await liveState.activity(ids);
  return ids.filter((id) => {
    const { recorded, interrupted, activeUntil, live } = activity.get(id);
    return !recorded && !interrupted && activeUntil === null && !live;
  });
}

// artefacts first: a failure in between leaves the Launch to find
// again
async function remove(ids: string[]): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  await mongo.launchArtefacts.deleteMany({ launch: { $in: ids } });
  return await launchHistory.remove(ids);
}
