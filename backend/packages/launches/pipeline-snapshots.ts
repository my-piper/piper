import mongo, { mongo as mongoClient } from "app/mongo";
import { createHash } from "node:crypto";
import { createLogger } from "utils/logger";
import { stableStringify } from "utils/stable-stringify";

const logger = createLogger("pipeline-snapshots");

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
const DAY_SECONDS = 24 * 60 * 60;
// Mongo's TTL monitor deletes a snapshot through this index (migration
// 000035) once `usedAt` is older than its expireAfterSeconds
const TTL_KEY = { usedAt: 1 };
// listIndexes on a collection that does not exist yet
const NAMESPACE_NOT_FOUND = 26;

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

/** The TTL of snapshots for a retention of `keepDays`: a grace day longer. */
export function snapshotTtlSeconds(keepDays: number): number {
  return (keepDays + SNAPSHOT_GRACE_DAYS) * DAY_SECONDS;
}

/** The expireAfterSeconds of the TTL index on `usedAt`, or null without one. */
async function currentTtlSeconds(): Promise<number | null> {
  const indexes = await mongo.pipelineSnapshots
    .listIndexes()
    .toArray()
    .catch((error: { code?: number }) => {
      if (error.code === NAMESPACE_NOT_FOUND) {
        return [];
      }
      throw error;
    });
  const ttl = indexes.find(
    ({ key, expireAfterSeconds }) =>
      expireAfterSeconds !== undefined &&
      JSON.stringify(key) === JSON.stringify(TTL_KEY)
  );
  return ttl?.expireAfterSeconds ?? null;
}

/**
 * Keeps the snapshots' TTL a grace day longer than the Launch retention
 * (ADR 0027), as `syncClickhouseRetention` does for ClickHouse: changes the
 * index with `collMod` only when its TTL differs. Without the TTL index
 * (migration 000035 not applied) it warns and changes nothing. Answers the
 * TTL it set, or null when it set none.
 */
export async function syncSnapshotRetention(
  keepDays: number
): Promise<number | null> {
  const expireAfterSeconds = snapshotTtlSeconds(keepDays);
  const current = await currentTtlSeconds();
  if (current === null) {
    logger.warn(
      "pipelineSnapshots has no TTL index on usedAt: apply the Mongo migrations"
    );
    return null;
  }
  if (current === expireAfterSeconds) {
    return null;
  }
  await mongoClient.db(mongo.pipelineSnapshots.dbName).command({
    collMod: mongo.pipelineSnapshots.collectionName,
    index: { keyPattern: TTL_KEY, expireAfterSeconds },
  });
  logger.info(
    `TTL of pipelineSnapshots: ${current} → ${expireAfterSeconds} seconds`
  );
  return expireAfterSeconds;
}
