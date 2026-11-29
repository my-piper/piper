import mongo from "app/mongo";
import { Batch } from "models/batch";
import { User } from "models/user";
import { toModels } from "utils/models";
import { isAdmin } from "utils/roles";

/** Every Batch for admins, only their own for other users. */
export async function listBatches(currentUser: User): Promise<Batch[]> {
  return toModels(
    await mongo.batches
      .find(isAdmin(currentUser) ? {} : { "createdBy._id": currentUser._id })
      .toArray(),
    Batch
  );
}
