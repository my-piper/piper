import type { TestResult, TestRun } from "models/test-run";

/** The Test Runs of one target of a Project: the saved Project or a Draft. */
export type RunTarget = { project: string; target: string };

/** A page of a Project's Test Runs, newest first. */
export type RunsQuery = {
  project: string;
  // only the runs of this target
  target?: string;
  // only the runs listed after this one
  cursor?: string;
  limit: number;
};

/**
 * The storage port of the Test Runs (ADR 0040). It owns how a run is stored
 * and every change of it, each in a way that holds against the others: a
 * target runs one run at a time, a case gets one verdict, and a run ends when
 * its last case has one. Unit tests swap the adapter for
 * `MemoryTestRunStore`; `tests/helpers/test-run-store-contract.ts` holds both
 * to the same rules. It imports no package, so the packages the Test Runs
 * service itself uses (Deploy Drafts) can call it.
 */
export interface TestRunStore {
  /**
   * Stores a new run; false, storing nothing, when it is running and its
   * target already has a run in progress.
   */
  add(run: TestRun): Promise<boolean>;

  /** Whether the target has a run in progress. */
  hasRunning(of: RunTarget): Promise<boolean>;

  /** Whether the run is still in progress. */
  isRunning(_id: string): Promise<boolean>;

  /**
   * A run with every result in full, without the output types, or null when
   * there is none, or none of the Project given.
   */
  get(_id: string, project?: string): Promise<TestRun | null>;

  /**
   * A page of runs, newest first, without the output types. Each result has
   * only its case, name, status, Launch and end.
   */
  list(query: RunsQuery): Promise<TestRun[]>;

  /**
   * The newest full run of a target that wasn't stopped, which the publish
   * gate reads, or null; its results as `list` gives them.
   */
  verdict(of: RunTarget): Promise<TestRun | null>;

  /**
   * The run with a case that started this Launch, with its output types and
   * results in full, or null.
   */
  ofLaunch(launch: string): Promise<TestRun | null>;

  /** Every run in progress: its `_id`, start and results. */
  listRunning(): Promise<TestRun[]>;

  /**
   * Gives the case of the Launch its verdict and ends the run when it was the
   * last one open; whether the case still waited for one.
   */
  settle(
    _id: string,
    launch: string,
    verdict: Partial<TestResult>
  ): Promise<boolean>;

  /**
   * Fails the case whose Launch did not start and takes the Launch off it, in
   * one step; ends the run as `settle` does. Whether the case was still open.
   */
  failStart(_id: string, launch: string, error: string): Promise<boolean>;

  /**
   * Ends a run in progress none of whose cases is open, which `settle` leaves
   * only when it was cut short: passed when every case passed, else failed.
   */
  close(_id: string): Promise<void>;

  /**
   * Stops a run in progress of the Project, and its open cases with it, in
   * one step. Returns the results that were open, or null when no such run
   * was in progress.
   */
  stop(_id: string, project: string): Promise<TestResult[] | null>;

  /** Takes the Launch off these cases of a run, as it was never started. */
  forgetLaunches(_id: string, cases: string[]): Promise<void>;

  /**
   * Deletes the runs of a target that keeping `keep` of them drops: those
   * beyond the newest `keep`, except a run in progress and the verdict the
   * publish gate reads once no later run is in progress.
   */
  prune(of: RunTarget, keep: number): Promise<void>;

  /** How many runs `pruneAll` would delete now. */
  countBeyond(keep: number): Promise<number>;

  /** Prunes every target of every Project; how many runs it deleted. */
  pruneAll(keep: number): Promise<number>;

  /** Deletes a run. */
  remove(_id: string): Promise<void>;

  /**
   * Deletes the runs of a target, as discarding or publishing its Draft does.
   * One in progress is deleted too: its Launches end on their own and find no
   * case to judge.
   */
  removeTarget(of: RunTarget): Promise<void>;

  /** Deletes every run of a Project that is being deleted. */
  removeProject(project: string): Promise<void>;
}

/** What pruning reads of a run. */
export type RunRow = { _id: string; full?: boolean; status: string };

/** The runs of one target, newest first, that keeping `keep` of them drops. */
export function runsBeyond(runs: RunRow[], keep: number): string[] {
  // a run in progress may still be stopped: the verdict is an ended one
  const verdict = runs.find(
    ({ full, status }) => full && status !== "stopped" && status !== "running"
  );
  return runs
    .slice(keep)
    .filter(({ _id, status }) => _id !== verdict?._id && status !== "running")
    .map(({ _id }) => _id);
}

/** How a run with no open case ended. */
export function outcomeOf(results: Pick<TestResult, "status">[]) {
  return results.every(({ status }) => status === "passed")
    ? "passed"
    : "failed";
}
