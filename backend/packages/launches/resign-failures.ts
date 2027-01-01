import { errorSignature } from "./error-signature";
import { launchHistory, SignedFailures, StoredFailure } from "./history";

// the Launches written in one bulk write
const BATCH = 500;

export type FailuresResign = {
  // stored Launches with failures that were read
  checked: number;
  // those whose signatures changed
  changed: number;
};

// each failure's signature as errorSignature gives it today, by its place in
// the list, for the failures whose stored one differs
function changedSignatures(failures: StoredFailure[]): Map<number, string> {
  const signatures = new Map<number, string>();
  failures.forEach(({ message, cause, signature }, i) => {
    const signed = errorSignature(cause ?? message ?? "");
    if (signed !== signature) {
      signatures.set(i, signed);
    }
  });
  return signatures;
}

/**
 * Signs each stored Launch failure again with the current errorSignature, as
 * after a change to what a signature replaces (#1046, URLs): only the
 * signatures that differ are written, so running it again changes nothing.
 * With `dryRun` nothing is written.
 */
export async function resignFailures({
  dryRun = false,
}: { dryRun?: boolean } = {}): Promise<FailuresResign> {
  const result: FailuresResign = { checked: 0, changed: 0 };
  let batch: SignedFailures[] = [];
  for await (const { _id, failures } of launchHistory.withFailures()) {
    result.checked++;
    const signatures = changedSignatures(failures);
    if (signatures.size === 0) {
      continue;
    }
    result.changed++;
    batch.push({ _id, signatures });
    if (batch.length >= BATCH) {
      if (!dryRun) {
        await launchHistory.signFailures(batch);
      }
      batch = [];
    }
  }
  if (!dryRun) {
    await launchHistory.signFailures(batch);
  }
  return result;
}
