import mongo from "app/mongo";

/** Removes a Node from the catalog; a missing one is no error. */
export async function deleteNode(_id: string) {
  await mongo.nodes.deleteOne({ _id });
}
