import mongo from "app/mongo";
import { liveState } from "./live-state";

/** Stores the live Launch's errors on its document, and returns them. */
export async function storeLaunchErrors(launch: string): Promise<string[]> {
  const errors = await liveState.errors(launch);
  await mongo.launches.updateOne({ _id: launch }, { $set: { errors } });
  return errors;
}
