import mongo from "app/mongo";
import { LaunchArtefact } from "models/launch";
import { toInstance, toPlain } from "utils/transform";

/**
 * Writes a Launch Artefact once and returns the stored one: a job that runs
 * again with the same artefact id (a stalled job redelivered, a retry) keeps
 * the first document, its `cursor` and `filledAt` included.
 */
export async function saveArtefact(
  artefact: LaunchArtefact
): Promise<LaunchArtefact> {
  const { _id, ...fields } = toPlain(artefact) as { _id: string };
  const stored = await mongo.launchArtefacts.findOneAndUpdate(
    { _id },
    { $setOnInsert: fields },
    { upsert: true, returnDocument: "after" }
  );
  return toInstance(stored, LaunchArtefact);
}
