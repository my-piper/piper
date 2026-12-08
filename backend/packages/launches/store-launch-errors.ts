import mongo from "app/mongo";
import { toPlain } from "utils/transform";
import { liveState } from "./live-state";

/**
 * Stores the live Launch's errors, and its errors with their Nodes, on its
 * document, and returns the errors.
 */
export async function storeLaunchErrors(launch: string): Promise<string[]> {
  const [errors, failures] = await Promise.all([
    liveState.errors(launch),
    liveState.failures(launch),
  ]);
  await mongo.launches.updateOne(
    { _id: launch },
    { $set: { errors, failures: failures.map((failure) => toPlain(failure)) } }
  );
  return errors;
}
