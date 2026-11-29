import mongo from "app/mongo";
import { toPlain } from "core-kit/packages/transform";
import { Batch } from "models/batch";
import { User } from "models/user";
import { sid } from "utils/string";

/** Creates an empty Batch owned by the user. */
export async function addBatch(
  currentUser: User,
  { title }: Batch
): Promise<Batch> {
  const batch = new Batch({
    _id: sid(),
    createdAt: new Date(),
    createdBy: new User({ _id: currentUser._id }),
    title,
  });
  await mongo.batches.insertOne(toPlain(batch) as { _id: string });

  return batch;
}
