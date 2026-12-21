import mongo from "app/mongo";
import { errorSignature } from "packages/launches/error-signature";

// the Launches written in one bulk write
const BATCH = 500;

type StoredFailure = { message?: string; cause?: string; signature?: string };
type Update = { _id: string; signatures: Record<string, string> };

export type FailuresResign = {
  // stored Launches with failures that were read
  checked: number;
  // those whose signatures changed
  changed: number;
};

// each failure's signature as errorSignature gives it today, by its path in
// `failures`, for the failures whose stored one differs
function changedSignatures(failures: StoredFailure[]): Record<string, string> {
  const signatures: Record<string, string> = {};
  failures.forEach(({ message, cause, signature }, i) => {
    const signed = errorSignature(cause ?? message ?? "");
    if (signed !== signature) {
      signatures[`failures.${i}.signature`] = signed;
    }
  });
  return signatures;
}

async function write(updates: Update[]) {
  if (updates.length === 0) {
    return;
  }
  await mongo.launches.bulkWrite(
    updates.map(({ _id, signatures }) => ({
      updateOne: { filter: { _id }, update: { $set: signatures } },
    })),
    { ordered: false }
  );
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
  const cursor = mongo.launches.find(
    { "failures.0": { $exists: true } },
    { projection: { _id: 1, failures: 1 } }
  );
  let batch: Update[] = [];
  for await (const launch of cursor) {
    result.checked++;
    const failures = (launch as { failures?: StoredFailure[] }).failures ?? [];
    const signatures = changedSignatures(failures);
    if (Object.keys(signatures).length === 0) {
      continue;
    }
    result.changed++;
    batch.push({ _id: launch._id, signatures });
    if (batch.length >= BATCH) {
      if (!dryRun) {
        await write(batch);
      }
      batch = [];
    }
  }
  if (!dryRun) {
    await write(batch);
  }
  return result;
}
