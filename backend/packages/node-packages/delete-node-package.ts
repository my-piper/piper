import mongo from "app/mongo";
import { NotFoundError } from "types/errors";

/** Removes a Node Package from the catalog; its Nodes stay. */
export async function deleteNodePackage(_id: string) {
  const { deletedCount } = await mongo.nodePackages.deleteOne({ _id });
  if (deletedCount <= 0) {
    throw new NotFoundError();
  }
}
