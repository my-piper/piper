import mongo from "app/mongo";
import { launchRunStatuses } from "./get-launch-run";

const BATCH = 500;

/**
 * Copies the recorded status of each stored Launch without one from its
 * launch_runs row (#766). Launches that ended before recordLaunchRun kept
 * their status have none; a Launch without a row (unfinished, or its row
 * expired after 90 days) is left as it is. Running it again finds only those.
 */
export async function backfillLaunchStatuses({
  dryRun = false,
}: { dryRun?: boolean } = {}): Promise<{ filled: number; left: number }> {
  let filled = 0;
  let left = 0;
  let after: string | null = null;
  for (;;) {
    const batch = await mongo.launches
      .find<{ _id: string }>(
        {
          status: { $exists: false },
          ...(after !== null && { _id: { $gt: after } }),
        },
        { projection: { _id: 1 } }
      )
      .sort({ _id: 1 })
      .limit(BATCH)
      .toArray();
    if (batch.length === 0) {
      break;
    }
    after = batch.at(-1)._id;

    const statuses = await launchRunStatuses(batch.map(({ _id }) => _id));
    left += batch.length - statuses.size;
    filled += statuses.size;
    if (!dryRun && statuses.size > 0) {
      await mongo.launches.bulkWrite(
        [...statuses].map(([_id, status]) => ({
          updateOne: {
            filter: { _id, status: { $exists: false } },
            update: { $set: { status } },
          },
        }))
      );
    }
  }
  return { filled, left };
}
