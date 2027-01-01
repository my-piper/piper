import mongo from "app/mongo";
import { toInstance, toPlain } from "utils/transform";
import { TestResult, TestRun } from "models/test-run";
import { MongoServerError } from "mongodb";
import { toModels } from "utils/models";
import {
  outcomeOf,
  RunRow,
  runsBeyond,
  RunsQuery,
  RunTarget,
  TestRunStore,
} from "./run-store";

// what a list leaves out of a run: its results keep their case, name, status,
// Launch and end
const ROW = {
  outputTypes: 0,
  "results.inputs": 0,
  "results.checks": 0,
  "results.checkResults": 0,
  "results.error": 0,
  "results.problems": 0,
} as const;

/** Whether the index that allows one run in progress per target refused. */
function isTargetTaken(e: unknown) {
  return (
    e instanceof MongoServerError &&
    e.code === 11000 &&
    "target" in (e.keyPattern ?? {})
  );
}

/** The runs, of every Project and target, that keeping `keep` drops. */
async function beyond(keep: number): Promise<string[]> {
  const targets = await mongo.testRuns
    .aggregate<{ runs: RunRow[] }>([
      { $sort: { _id: -1 } },
      {
        $group: {
          _id: { project: "$project", target: "$target" },
          runs: { $push: { _id: "$_id", full: "$full", status: "$status" } },
        },
      },
      // a target with no more runs than are kept loses none
      { $match: { [`runs.${keep}`]: { $exists: true } } },
    ])
    .toArray();
  return targets.flatMap(({ runs }) => runsBeyond(runs, keep));
}

async function removeEnded(ids: string[]): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  const { deletedCount } = await mongo.testRuns.deleteMany({
    _id: { $in: ids },
    status: { $ne: "running" },
  });
  return deletedCount;
}

/** The Test Runs in the `testRuns` collection (migration 000046). */
export class MongoTestRunStore implements TestRunStore {
  async add(run: TestRun) {
    try {
      await mongo.testRuns.insertOne(toPlain(run) as { _id: string });
      return true;
    } catch (e) {
      if (isTargetTaken(e)) {
        return false;
      }
      throw e;
    }
  }

  async hasRunning({ project, target }: RunTarget) {
    const running = await mongo.testRuns.findOne(
      { project, target, status: "running" },
      { projection: { _id: 1 } }
    );
    return !!running;
  }

  async isRunning(_id: string) {
    const running = await mongo.testRuns.findOne(
      { _id, status: "running" },
      { projection: { _id: 1 } }
    );
    return !!running;
  }

  async get(_id: string, project?: string) {
    const stored = await mongo.testRuns.findOne(
      { _id, ...(project !== undefined && { project }) },
      { projection: { outputTypes: 0 } }
    );
    return stored ? toInstance(stored as object, TestRun) : null;
  }

  async list({ project, target, cursor, limit }: RunsQuery) {
    return toModels(
      await mongo.testRuns
        .find(
          {
            project,
            ...(target ? { target } : {}),
            ...(cursor ? { _id: { $lt: cursor } } : {}),
          },
          { projection: ROW }
        )
        .sort({ _id: -1 })
        .limit(limit)
        .toArray(),
      TestRun
    );
  }

  async verdict({ project, target }: RunTarget) {
    const [stored] = await mongo.testRuns
      .find(
        { project, target, full: true, status: { $ne: "stopped" } },
        { projection: ROW }
      )
      .sort({ _id: -1 })
      .limit(1)
      .toArray();
    return stored ? toInstance(stored as object, TestRun) : null;
  }

  async ofLaunch(launch: string) {
    const stored = await mongo.testRuns.findOne(
      { "results.launch": launch },
      { projection: { _id: 1, outputTypes: 1, results: 1 } }
    );
    return stored ? toInstance(stored as object, TestRun) : null;
  }

  async listRunning() {
    return toModels(
      await mongo.testRuns
        .find(
          { status: "running" },
          { projection: { _id: 1, startedAt: 1, results: 1 } }
        )
        .toArray(),
      TestRun
    );
  }

  async settle(_id: string, launch: string, verdict: Partial<TestResult>) {
    return await this.end(_id, launch, verdict);
  }

  async failStart(_id: string, launch: string, error: string) {
    return await this.end(
      _id,
      launch,
      { status: "failed", error },
      { $unset: { "results.$.launch": "" } }
    );
  }

  private async end(
    _id: string,
    launch: string,
    verdict: Partial<TestResult>,
    also: { $unset?: Record<string, ""> } = {}
  ) {
    const given = toPlain(
      new TestResult({ ...verdict, finishedAt: new Date() })
    );
    const { modifiedCount } = await mongo.testRuns.updateOne(
      { _id, results: { $elemMatch: { launch, status: "running" } } },
      {
        $set: Object.fromEntries(
          Object.entries(given).map(([key, value]) => [
            `results.$.${key}`,
            value,
          ])
        ),
        ...also,
      }
    );
    await this.close(_id);
    return modifiedCount > 0;
  }

  async close(_id: string) {
    const stored = await mongo.testRuns.findOne({ _id, status: "running" });
    if (!stored) {
      return;
    }
    const { results } = toInstance(stored as object, TestRun);
    if (results.some(({ status }) => status === "running")) {
      return;
    }
    await mongo.testRuns.updateOne(
      // one stopped or closed meanwhile keeps its end
      {
        _id,
        status: "running",
        results: { $not: { $elemMatch: { status: "running" } } },
      },
      { $set: { status: outcomeOf(results), finishedAt: new Date() } }
    );
  }

  async stop(_id: string, project: string) {
    const now = new Date();
    const before = await mongo.testRuns.findOneAndUpdate(
      { _id, project, status: "running" },
      {
        $set: {
          status: "stopped",
          finishedAt: now,
          "results.$[open].status": "stopped",
          "results.$[open].finishedAt": now,
        },
      },
      {
        arrayFilters: [{ "open.status": "running" }],
        returnDocument: "before",
      }
    );
    return before
      ? toInstance(before as object, TestRun).results.filter(
          ({ status }) => status === "running"
        )
      : null;
  }

  async forgetLaunches(_id: string, cases: string[]) {
    if (cases.length > 0) {
      await mongo.testRuns.updateOne(
        { _id },
        { $unset: { "results.$[unstarted].launch": "" } },
        { arrayFilters: [{ "unstarted.case": { $in: cases } }] }
      );
    }
  }

  async prune({ project, target }: RunTarget, keep: number) {
    const runs = await mongo.testRuns
      .find<RunRow>(
        { project, target },
        { projection: { _id: 1, full: 1, status: 1 } }
      )
      .sort({ _id: -1 })
      .toArray();
    await removeEnded(runsBeyond(runs, keep));
  }

  async countBeyond(keep: number) {
    return (await beyond(keep)).length;
  }

  async pruneAll(keep: number) {
    return await removeEnded(await beyond(keep));
  }

  async remove(_id: string) {
    await mongo.testRuns.deleteOne({ _id });
  }

  async removeTarget({ project, target }: RunTarget) {
    await mongo.testRuns.deleteMany({ project, target });
  }

  async removeProject(project: string) {
    await mongo.testRuns.deleteMany({ project });
  }
}

/** The store the application uses. */
export const testRunStore: TestRunStore = new MongoTestRunStore();
