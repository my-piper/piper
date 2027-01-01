import { toInstance, toPlain } from "utils/transform";
import groupBy from "lodash/groupBy";
import omit from "lodash/omit";
import pick from "lodash/pick";
import { TestResult, TestRun } from "models/test-run";
import {
  outcomeOf,
  runsBeyond,
  RunsQuery,
  RunTarget,
  TestRunStore,
} from "./run-store";

/** A result as stored; suites seed any other field of the models too. */
export type StoredTestResult = {
  status: string;
  case?: string;
  launch?: string;
  [field: string]: unknown;
};

/** A Test Run as stored: plain data. */
export type StoredTestRun = {
  _id: string;
  project: string;
  target: string;
  full?: boolean;
  status: string;
  startedAt?: Date;
  finishedAt?: Date;
  results: StoredTestResult[];
  [field: string]: unknown;
};

// the fields of a result a list shows, as the Mongo store's projection
const RESULT_ROW = ["case", "name", "status", "launch", "finishedAt"];

// the newest first; ids compared by code unit, as Mongo compares strings
function newest(a: StoredTestRun, b: StoredTestRun) {
  return a._id < b._id ? 1 : a._id > b._id ? -1 : 0;
}

// a copy, as a read of the database gives
function toRun(stored: object) {
  return toInstance(structuredClone(stored), TestRun);
}

function toRow(run: StoredTestRun) {
  return toRun({
    ...omit(run, "outputTypes"),
    results: run.results.map((result) => pick(result, RESULT_ROW)),
  });
}

/**
 * An in-memory TestRunStore for unit tests, keeping the rules of the real one.
 * Runs go in and out as plain data, as they would through Mongo.
 */
export class MemoryTestRunStore implements TestRunStore {
  /** The stored runs by `_id`, for suites to look at. */
  readonly runs = new Map<string, StoredTestRun>();

  /** Replaces what is stored with these documents. */
  seed(...runs: object[]) {
    this.runs.clear();
    for (const run of structuredClone(runs) as StoredTestRun[]) {
      this.runs.set(run._id, { ...run, results: run.results ?? [] });
    }
    return this.runs;
  }

  async add(run: TestRun) {
    // no await before the write: two runs added at once can't both get in
    if (run.status === "running" && this.isTaken(run)) {
      return false;
    }
    const plain = structuredClone(toPlain(run)) as StoredTestRun;
    this.runs.set(plain._id, plain);
    return true;
  }

  async hasRunning(of: RunTarget) {
    return this.isTaken(of);
  }

  async isRunning(_id: string) {
    return this.runs.get(_id)?.status === "running";
  }

  async get(_id: string, project?: string) {
    const run = this.runs.get(_id);
    return run && (project === undefined || run.project === project)
      ? toRun(omit(run, "outputTypes"))
      : null;
  }

  async list({ project, target, cursor, limit }: RunsQuery) {
    return this.sorted()
      .filter(
        (run) =>
          run.project === project &&
          (!target || run.target === target) &&
          (!cursor || run._id < cursor)
      )
      .slice(0, limit)
      .map(toRow);
  }

  async verdict(of: RunTarget) {
    const run = this.at(of).find(
      ({ full, status }) => full === true && status !== "stopped"
    );
    return run ? toRow(run) : null;
  }

  async ofLaunch(launch: string) {
    const run = [...this.runs.values()].find(({ results }) =>
      results.some((result) => result.launch === launch)
    );
    return run ? toRun(pick(run, ["_id", "outputTypes", "results"])) : null;
  }

  async listRunning() {
    return [...this.runs.values()]
      .filter(({ status }) => status === "running")
      .map((run) => toRun(pick(run, ["_id", "startedAt", "results"])));
  }

  async settle(_id: string, launch: string, verdict: Partial<TestResult>) {
    const result = this.runs
      .get(_id)
      ?.results.find((r) => r.launch === launch && r.status === "running");
    if (result) {
      const given = new TestResult({ ...verdict, finishedAt: new Date() });
      Object.assign(result, structuredClone(toPlain(given)));
    }
    await this.close(_id);
    return !!result;
  }

  async failStart(_id: string, launch: string, error: string) {
    const result = this.runs
      .get(_id)
      ?.results.find((r) => r.launch === launch && r.status === "running");
    if (result) {
      delete result.launch;
      Object.assign(result, {
        status: "failed",
        error,
        finishedAt: new Date(),
      });
    }
    await this.close(_id);
    return !!result;
  }

  async close(_id: string) {
    const run = this.runs.get(_id);
    if (
      run?.status === "running" &&
      run.results.every(({ status }) => status !== "running")
    ) {
      run.status = outcomeOf(run.results as unknown as TestResult[]);
      run.finishedAt = new Date();
    }
  }

  async stop(_id: string, project: string) {
    const run = this.runs.get(_id);
    if (run?.project !== project || run.status !== "running") {
      return null;
    }
    const finishedAt = new Date();
    const open = run.results.filter(({ status }) => status === "running");
    const before = toRun({ results: open }).results;
    for (const stopped of [run, ...open]) {
      Object.assign(stopped, { status: "stopped", finishedAt });
    }
    return before;
  }

  async forgetLaunches(_id: string, cases: string[]) {
    for (const result of this.runs.get(_id)?.results ?? []) {
      if (cases.includes(result.case)) {
        delete result.launch;
      }
    }
  }

  async prune(of: RunTarget, keep: number) {
    this.drop(runsBeyond(this.at(of), keep));
  }

  async countBeyond(keep: number) {
    return this.beyond(keep).length;
  }

  async pruneAll(keep: number) {
    return this.drop(this.beyond(keep));
  }

  async remove(_id: string) {
    this.runs.delete(_id);
  }

  async removeTarget(of: RunTarget) {
    this.drop(this.at(of).map(({ _id }) => _id));
  }

  async removeProject(project: string) {
    this.drop(
      this.sorted()
        .filter((run) => run.project === project)
        .map(({ _id }) => _id)
    );
  }

  private sorted() {
    return [...this.runs.values()].sort(newest);
  }

  private at({ project, target }: RunTarget) {
    return this.sorted().filter(
      (run) => run.project === project && run.target === target
    );
  }

  private isTaken(of: RunTarget) {
    return this.at(of).some(({ status }) => status === "running");
  }

  private beyond(keep: number) {
    const targets = groupBy(this.sorted(), ({ project, target }) =>
      JSON.stringify([project, target])
    );
    return Object.values(targets).flatMap((runs) => runsBeyond(runs, keep));
  }

  private drop(ids: string[]) {
    return ids.filter((_id) => this.runs.delete(_id)).length;
  }
}
