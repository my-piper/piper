import mongo from "app/mongo";
import mapValues from "lodash/mapValues";
import { ENDED_STATUSES, LaunchRunStatus } from "models/launch-run";
import { InterruptCause } from "models/interrupt-cause";
import { readErrorGroups } from "./mongo-error-groups";
import { pageFilter, visibilityFilter } from "./mongo-filters";
import {
  savePipelineSnapshot,
  snapshotPipeline,
  syncSnapshotRetention,
} from "./pipeline-snapshots";
import {
  ArchivedNode,
  ArchivedRun,
  Entries,
  LaunchesPage,
  LaunchHistory,
  LaunchRewrite,
  LaunchTimes,
  LaunchVisibility,
  LISTED_FIELDS,
  NodeRewrite,
  SignedFailures,
  StoredFailure,
  StoredLaunch,
} from "./store";

// how many ids a walk over old Launches reads at once
const WALK_BATCH = 500;

const projectionOf = (fields: readonly string[]): Record<string, 1> =>
  Object.fromEntries(["_id", ...fields].map((field) => [field, 1]));

// $literal keeps MongoDB from parsing user data in a pipeline update: keys
// with "." and strings starting with "$" (#815)
const literal = (value: unknown) => ({ $literal: value });

const merged = (path: string, entries: Entries) => ({
  $mergeObjects: [`$${path}`, literal(entries)],
});

async function* times(filter: object): AsyncGenerator<LaunchTimes> {
  yield* mongo.launches
    .find<LaunchTimes>(filter, {
      projection: projectionOf(["launchedAt", "startedAt"]),
    })
    .sort({ launchedAt: -1 });
}

/** The Launch history in Mongo. */
class MongoLaunchHistory implements LaunchHistory {
  async add(launch: { _id: string }) {
    await mongo.launches.insertOne(launch);
  }

  async setStarted(_id: string, startedAt: Date) {
    await mongo.launches.updateOne({ _id }, { $set: { startedAt } });
  }

  async setInputs(_id: string, inputs: unknown) {
    await mongo.launches.updateOne({ _id }, { $set: { inputs } });
  }

  async setErrors(_id: string, errors: string[], failures: object[]) {
    await mongo.launches.updateOne({ _id }, { $set: { errors, failures } });
  }

  async setStatus(
    _id: string,
    status: LaunchRunStatus,
    interruptCause: InterruptCause | null
  ) {
    await mongo.launches.updateOne(
      { _id, status: { $exists: false } },
      { $set: { status, ...(interruptCause && { interruptCause }) } }
    );
  }

  async setOutput(_id: string, key: string, output: object, shown: object) {
    await mongo.launches.updateOne({ _id }, [
      {
        $set: {
          outputs: {
            $mergeObjects: [
              "$outputs",
              {
                [key]: { $mergeObjects: [`$outputs.${key}`, literal(output)] },
              },
            ],
          },
          archived: {
            $cond: [
              { $eq: [{ $type: "$archived" }, "object"] },
              {
                $mergeObjects: [
                  "$archived",
                  {
                    outputData: {
                      $mergeObjects: [
                        "$archived.outputData",
                        { [key]: literal(shown) },
                      ],
                    },
                  },
                ],
              },
              "$$REMOVE",
            ],
          },
        },
      },
    ]);
  }

  async archive(_id: string, run: ArchivedRun) {
    const { pipeline, errors, failures, status, interruptCause, nodes } = run;
    // marked used now, before the Launch refers to it (ADR 0027)
    const pipelineHash = await savePipelineSnapshot(pipeline);

    // the Launch first: one deleted meanwhile gets no Nodes to orphan
    const { matchedCount } = await mongo.launches.updateOne({ _id }, [
      {
        $set: {
          pipelineHash,
          errors: literal(errors),
          failures: literal(failures),
          ...(status && { status: { $ifNull: ["$status", status] } }),
          ...(status === "interrupted" &&
            interruptCause && {
              interruptCause: { $ifNull: ["$interruptCause", interruptCause] },
            }),
        },
      },
    ]);
    if (matchedCount === 0) {
      return false;
    }
    if (nodes.length > 0) {
      await mongo.launchNodes.bulkWrite(
        nodes.map((node) => ({
          updateOne: {
            filter: { _id: node._id },
            update: [{ $replaceWith: literal(node) }],
            upsert: true,
          },
        }))
      );
    }
    return true;
  }

  async completeArchive(_id: string, outputs: Entries, outputData: Entries) {
    await mongo.launches.updateOne({ _id }, [
      {
        $set: { archived: literal({ at: new Date(), outputs, outputData }) },
      },
    ]);
  }

  async addArchivedData(_id: string, outputData: Entries) {
    await mongo.launches.updateOne({ _id }, [
      {
        $set: {
          archived: {
            $mergeObjects: [
              "$archived",
              { outputData: merged("archived.outputData", outputData) },
            ],
          },
        },
      },
    ]);
  }

  async read<T extends object>(_id: string, fields?: readonly string[]) {
    return await mongo.launches.findOne<T & { _id: string }>(
      { _id },
      fields && { projection: projectionOf(fields) }
    );
  }

  async readMany<T extends object>(
    ids: string[],
    fields: readonly string[],
    visibleTo: LaunchVisibility = "all"
  ) {
    if (ids.length === 0) {
      return [];
    }
    return await mongo.launches
      .find<
        T & { _id: string }
      >({ _id: { $in: ids }, ...visibilityFilter(visibleTo) }, { projection: projectionOf(fields) })
      .toArray();
  }

  async list(page: LaunchesPage) {
    return await mongo.launches
      .find<StoredLaunch>(pageFilter(page), {
        projection: projectionOf(LISTED_FIELDS),
      })
      .sort({ launchedAt: -1 })
      .limit(page.limit)
      .toArray();
  }

  async childrenOf(parent: string) {
    return await mongo.launches.distinct("_id", { parent });
  }

  errorGroups = readErrorGroups;

  async readNode(launch: string, node: string) {
    return await mongo.launchNodes.findOne<ArchivedNode>({
      _id: `${launch}:${node}`,
    });
  }

  async readNodes(launch: string) {
    return await mongo.launchNodes.find<ArchivedNode>({ launch }).toArray();
  }

  readPipeline = snapshotPipeline;

  async countEndedBefore(before: Date) {
    return await mongo.launches.countDocuments({
      status: { $in: ENDED_STATUSES },
      launchedAt: { $lt: before },
    });
  }

  // both filters are served by the status_launched index
  async *launchedBefore(before: Date, which: "ended" | "unended") {
    const cursor = mongo.launches.find<{ _id: string }>(
      {
        // only an ended Launch stores a status (setStatus)
        status: which === "ended" ? { $in: ENDED_STATUSES } : null,
        launchedAt: { $lt: before },
      },
      { projection: { _id: 1 }, batchSize: WALK_BATCH }
    );
    for await (const { _id } of cursor) {
      yield _id;
    }
  }

  unarchived(since: Date) {
    return times({
      status: { $in: ENDED_STATUSES },
      launchedAt: { $gte: since },
      // `null`, not `$exists: false`: only this form uses the partial index
      // unarchived_status_launched (#938), which holds the unarchived Launches
      // alone; status_launched would read every ended Launch of the retention
      archived: null,
    });
  }

  unended(since: Date, before: Date) {
    return times({
      status: null,
      launchedAt: { $gte: since, $lt: before },
    });
  }

  async remove(ids: string[]) {
    if (ids.length === 0) {
      return 0;
    }
    await mongo.launchNodes.deleteMany({ launch: { $in: ids } });
    const { deletedCount } = await mongo.launches.deleteMany({
      _id: { $in: ids },
    });
    return deletedCount;
  }

  async removeOrphanNodes(since: Date) {
    const recent = (await mongo.launchNodes.distinct("launch", {
      archivedAt: { $gte: since },
    })) as string[];
    if (recent.length === 0) {
      return 0;
    }
    const existing = new Set(
      await mongo.launches.distinct("_id", { _id: { $in: recent } })
    );
    const orphans = recent.filter((id) => !existing.has(id));
    if (orphans.length > 0) {
      await mongo.launchNodes.deleteMany({ launch: { $in: orphans } });
    }
    return orphans.length;
  }

  async *withFailures() {
    yield* mongo.launches.find<{ _id: string; failures: StoredFailure[] }>(
      { "failures.0": { $exists: true } },
      { projection: projectionOf(["failures"]) }
    );
  }

  async signFailures(signed: SignedFailures[]) {
    if (signed.length === 0) {
      return;
    }
    await mongo.launches.bulkWrite(
      signed.map(({ _id, signatures }) => ({
        updateOne: {
          filter: { _id },
          update: {
            $set: Object.fromEntries(
              [...signatures].map(([i, signature]) => [
                `failures.${i}.signature`,
                signature,
              ])
            ),
          },
        },
      })),
      { ordered: false }
    );
  }

  async rewrite(_id: string, changes: LaunchRewrite) {
    const { outputs, archivedOutputs, archivedOutputData, ...replaced } =
      changes;
    const archive = {
      ...(archivedOutputs && {
        outputs: merged("archived.outputs", archivedOutputs),
      }),
      ...(archivedOutputData && {
        outputData: merged("archived.outputData", archivedOutputData),
      }),
    };
    const fields = {
      ...mapValues(replaced, literal),
      ...(outputs && { outputs: merged("outputs", outputs) }),
      ...(Object.keys(archive).length > 0 && {
        archived: { $mergeObjects: ["$archived", archive] },
      }),
    };
    if (Object.keys(fields).length > 0) {
      await mongo.launches.updateOne({ _id }, [{ $set: fields }]);
    }
  }

  async rewriteNodes(changes: NodeRewrite[]) {
    if (changes.length === 0) {
      return;
    }
    await mongo.launchNodes.bulkWrite(
      changes.map(({ _id, fields }) => ({
        updateOne: {
          filter: { _id },
          update: [{ $set: mapValues(fields, literal) }],
        },
      }))
    );
  }

  syncPipelineRetention = syncSnapshotRetention;
}

export const mongoHistory = new MongoLaunchHistory();
