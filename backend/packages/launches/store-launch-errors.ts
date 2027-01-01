import { toPlain } from "utils/transform";
import { signedFailure } from "./error-signature";
import { launchHistory } from "./history";
import { liveState } from "./live-state";

/**
 * Stores the live Launch's errors, and its errors with their Nodes and
 * Error Signatures, on its document, and returns the errors.
 */
export async function storeLaunchErrors(launch: string): Promise<string[]> {
  const [errors, failures] = await Promise.all([
    liveState.errors(launch),
    liveState.failures(launch),
  ]);
  await launchHistory.setErrors(
    launch,
    errors,
    failures.map((failure) => toPlain(signedFailure(failure)))
  );
  return errors;
}
