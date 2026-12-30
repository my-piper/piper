import { MongoServerError } from "mongodb";
import type { Mock } from "vitest";

/** A Test Run as `testRuns` stores it. */
export type StoredTestRun = {
  _id: string;
  project: string;
  target: string;
  status: string;
  startedAt: Date;
  finishedAt?: Date;
  results: Array<{ status: string; launch?: string; [key: string]: unknown }>;
  [key: string]: unknown;
};

export type TestRunsDouble = Record<
  | "insertOne"
  | "findOne"
  | "find"
  | "updateOne"
  | "findOneAndUpdate"
  | "deleteOne"
  | "deleteMany",
  Mock
>;

// Only the filters the Test Runs service sends.
function matches(run: StoredTestRun, filter: object): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    switch (key) {
      case "_id":
        return typeof expected === "string"
          ? run._id === expected
          : (!expected.$lt || run._id < expected.$lt) &&
              (!expected.$in || expected.$in.includes(run._id));
      case "project":
      case "target":
      case "full":
        return run[key] === expected;
      case "status":
        return typeof expected === "string"
          ? run.status === expected
          : run.status !== expected.$ne;
      case "results.launch":
        return run.results.some(({ launch }) => launch === expected);
      case "results": {
        const element = expected.$not?.$elemMatch ?? expected.$elemMatch;
        const found = run.results.some((result) =>
          Object.entries(element).every(([k, v]) => result[k] === v)
        );
        return expected.$not ? !found : found;
      }
      default:
        throw new Error(`Unexpected testRuns filter key ${key}`);
    }
  });
}

function project(run: StoredTestRun, projection?: Record<string, number>) {
  const copy: Record<string, unknown> = structuredClone(run);
  if (!projection) {
    return copy;
  }
  const entries = Object.entries(projection);
  if (entries.every(([, keep]) => keep === 0)) {
    for (const [path] of entries) {
      const [key, field] = path.split(".");
      if (field) {
        (copy[key] as Record<string, unknown>[]).forEach(
          (item: Record<string, unknown>) => delete item[field]
        );
      } else {
        delete copy[key];
      }
    }
    return copy;
  }
  return Object.fromEntries(
    Object.entries(copy).filter(
      ([key]) => key === "_id" || projection[key] === 1
    )
  );
}

/**
 * The `testRuns` collection in memory behind the given mocks, with the unique
 * index on the running run of a target. Returns the stored runs by id.
 */
export function storeTestRuns(double: TestRunsDouble, ...runs: object[]) {
  const stored = new Map<string, StoredTestRun>();
  for (const run of runs as StoredTestRun[]) {
    stored.set(run._id, structuredClone(run));
  }
  const select = (filter: object) =>
    [...stored.values()].filter((run) => matches(run, filter));

  double.insertOne.mockImplementation(async (run: StoredTestRun) => {
    const conflict =
      run.status === "running" &&
      select({
        project: run.project,
        target: run.target,
        status: "running",
      }).length > 0;
    if (conflict) {
      throw new MongoServerError({
        message: "duplicate",
        code: 11000,
        keyPattern: { project: 1, target: 1 },
      });
    }
    stored.set(run._id, structuredClone(run));
  });
  double.findOne.mockImplementation(async (filter, options) => {
    const [run] = select(filter);
    return run ? project(run, options?.projection) : null;
  });
  double.find.mockImplementation((filter, options) => {
    let found = select(filter);
    let start = 0;
    let end: number | undefined;
    const cursor = {
      sort: () => {
        found = found.sort((a, b) => b._id.localeCompare(a._id));
        return cursor;
      },
      skip: (count: number) => {
        start = count;
        return cursor;
      },
      limit: (count: number) => {
        end = start + count;
        return cursor;
      },
      toArray: async () =>
        found.slice(start, end).map((run) => project(run, options?.projection)),
    };
    return cursor;
  });
  double.updateOne.mockImplementation(
    async (filter, { $set = {}, $unset = {} }) => {
      const [run] = select(filter);
      if (!run) {
        return { modifiedCount: 0 };
      }
      const element = filter.results?.$elemMatch;
      const positional = run.results.find((result) =>
        Object.entries(element ?? {}).every(([k, v]) => result[k] === v)
      );
      for (const [path, value] of Object.entries($set)) {
        const [, field] = path.split("results.$.");
        Object.assign(field ? positional : run, {
          [field ?? path]: structuredClone(value),
        });
      }
      for (const path of Object.keys($unset)) {
        const [, field] = path.split("results.$.");
        delete (field ? positional : run)[field ?? path];
      }
      return { modifiedCount: 1 };
    }
  );
  double.findOneAndUpdate.mockImplementation(async (filter, { $set }) => {
    const [run] = select(filter);
    if (!run) {
      return null;
    }
    const before = structuredClone(run);
    const open = run.results.filter(({ status }) => status === "running");
    for (const [path, value] of Object.entries($set)) {
      const [, field] = path.split("results.$[open].");
      for (const target of field ? open : [run]) {
        Object.assign(target, { [field ?? path]: value });
      }
    }
    return before;
  });
  double.deleteOne.mockImplementation(async (filter) => {
    const [found] = select(filter);
    if (found) {
      stored.delete(found._id);
    }
    return { deletedCount: found ? 1 : 0 };
  });
  double.deleteMany.mockImplementation(async (filter) => {
    const found = select(filter);
    found.forEach(({ _id }) => stored.delete(_id));
    return { deletedCount: found.length };
  });

  return stored;
}

/** A Test Case as far as the publish gate reads it. */
export type StoredTestCase = { project: string; updatedAt: Date };

/**
 * `testCases.countDocuments` over the given cases, for the filters the publish
 * gate sends.
 */
export function storeTestCases(count: Mock, ...cases: StoredTestCase[]) {
  count.mockImplementation(async (filter, options) => {
    const found = cases.filter((testCase) =>
      Object.entries(filter).every(([key, expected]) => {
        switch (key) {
          case "project":
            return testCase.project === expected;
          case "updatedAt":
            return testCase.updatedAt > (expected as { $gt: Date }).$gt;
          default:
            throw new Error(`Unexpected testCases filter key ${key}`);
        }
      })
    );
    return Math.min(found.length, options?.limit ?? found.length);
  });
}
