import mongo from "app/mongo";
import { createHash } from "node:crypto";
import subDays from "date-fns/subDays";
import { stableStringify } from "utils/stable-stringify";

/**
 * Archived Launches keep their pipeline as a reference to one snapshot per
 * content (ADR 0027): `pipelineSnapshots` `{ _id: <hash>, pipeline, usedAt }`,
 * and `pipelineHash` on `launches`. Launches of the same Deploy version, or of
 * an unchanged Project, share one.
 */
type Snapshot = { _id: string; pipeline: object; usedAt: Date };

// A Launch the retention keeps was launched after its cutoff, so archived
// after it too, and archiving marks the snapshot used before it stores the
// hash. The grace day is a margin on top, for clocks that differ between
// processes.
const SNAPSHOT_GRACE_DAYS = 1;

/** The hex SHA-256 of a plain pipeline's canonical JSON (sorted keys). */
export function pipelineHash(plain: object): string {
  return createHash("sha256")
    .update(stableStringify(plain) ?? "")
    .digest("hex");
}

/**
 * Stores the snapshot of a plain pipeline unless it is there, marks it used
 * at `now` (never earlier than it was), and answers its hash. The pipeline
 * goes in as `$literal`: user data may hold keys with "." or "$" (#815).
 */
export async function savePipelineSnapshot(
  plain: object,
  now = new Date()
): Promise<string> {
  const hash = pipelineHash(plain);
  await mongo.pipelineSnapshots.updateOne(
    { _id: hash },
    [
      {
        $set: {
          // the same hash is the same content: never rewritten
          pipeline: { $ifNull: ["$pipeline", { $literal: plain }] },
          usedAt: { $max: ["$usedAt", now] },
        },
      },
    ],
    { upsert: true }
  );
  return hash;
}

/**
 * The plain pipeline of a snapshot, or null. `fields` limits it to some of its
 * top-level fields (`["outputs"]`).
 */
export async function snapshotPipeline(
  hash: string,
  fields?: string[]
): Promise<object | null> {
  const projection = fields
    ? Object.fromEntries(fields.map((field) => [`pipeline.${field}`, 1]))
    : { pipeline: 1 };
  const snapshot = await mongo.pipelineSnapshots.findOne<Snapshot>(
    { _id: hash },
    { projection }
  );
  return snapshot?.pipeline ?? null;
}

/**
 * Deletes the snapshots no Launch the retention keeps can use: those last
 * used a grace day before the retention's cutoff. Answers how many went.
 */
export async function clearPipelineSnapshots(cutoff: Date): Promise<number> {
  const { deletedCount } = await mongo.pipelineSnapshots.deleteMany({
    usedAt: { $lt: subDays(cutoff, SNAPSHOT_GRACE_DAYS) },
  });
  return deletedCount;
}
