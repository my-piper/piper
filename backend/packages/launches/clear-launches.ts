import mongo from "app/mongo";

/** Deletes the Launches launched, and the artefacts filled, before a date. */
export async function clearLaunches(before: Date) {
  await mongo.launches.deleteMany({ launchedAt: { $lt: before } });
  await mongo.launchArtefacts.deleteMany({ filledAt: { $lt: before } });
}
