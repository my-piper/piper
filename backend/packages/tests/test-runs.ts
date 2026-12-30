import mongo from "app/mongo";
import { toInstance, toPlain } from "utils/transform";
import {
  ConflictError,
  DataError,
  NotFoundError,
  UserError,
} from "types/errors";
import { Launch, LaunchOptions } from "models/launch";
import type { LaunchRunStatus } from "models/launch-run";
import { LaunchRequest } from "models/launch-request";
import { Pipeline } from "models/pipeline";
import { Project } from "models/project";
import { RunScope } from "models/run-scope";
import { TestCase } from "models/test-case";
import {
  CANVAS_TARGET,
  draftTarget,
  StartTestRun,
  TestResult,
  TestRun,
  TestRunDraft,
  TestRunStatus,
} from "models/test-run";
import { User } from "models/user";
import { loadProject } from "packages/access/projects";
import { Deploy } from "models/deploy";
import { DeployDraft } from "models/deploy-draft";
import { draftOf } from "packages/deploy/drafts";
import { launch as launchDeploy } from "packages/deploy/launch";
import {
  resolveLaunchStatuses,
  storedStatuses,
} from "packages/launches/launch-status";
import { interrupt, run, state } from "packages/launches/launching";
import { planTestResult } from "packages/launches/test-result";
import { projectScope } from "packages/projects/project-scope";
import { MongoServerError } from "mongodb";
import { ulid } from "ulid";
import { createLogger } from "utils/logger";
import { toModels } from "utils/models";
import { sid } from "utils/string";
import { deletedAssetProblems } from "./assets";
import { evaluateChecks } from "./evaluate";
import { fitProblems } from "./fit";

const logger = createLogger("test-runs");

const PAGE_SIZE = 20;

/**
 * How many Test Runs a target keeps: a new run deletes the older ended ones
 * beyond it (ADR 0040).
 */
export const KEPT_TEST_RUNS = 5;

/** How long a case may have no Launch document before it counts as lost. */
const LOST_LAUNCH_GRACE_MS = 5 * 60 * 1000;

const RUN_IN_PROGRESS = "A test run of this project is already in progress";

export type TestRunsQuery = {
  /** Only the runs of this target. */
  target?: string;
  /** Test Runs before this cursor, newest first. */
  cursor?: string;
  /** The page size, PAGE_SIZE by default. */
  limit?: number;
};

/** What recording a Launch's end did to its case. */
export type RecordedResult =
  | "recorded"
  /** no Test Run waits for this Launch, or its case already has a verdict */
  | "ignored"
  /** the Launch has not ended */
  | "running";

/** Turns the duplicate-key error of the one-run-per-target index into a 409. */
function runConflict(e: unknown) {
  return e instanceof MongoServerError &&
    e.code === 11000 &&
    "target" in (e.keyPattern ?? {})
    ? new ConflictError(RUN_IN_PROGRESS)
    : e;
}

function plainResult(result: TestResult) {
  return toPlain(result) as Record<string, unknown>;
}

/**
 * The Launch Request of a case: exactly its inputs, with the values the
 * canvas gives the Nodes. It never takes the canvas's pipeline inputs, nor
 * its choice of Nodes to run (ADR 0040).
 */
function caseLaunchRequest(project: Project, testCase: TestCase) {
  const { nodes } = toPlain(project.launchRequest ?? new LaunchRequest()) as {
    nodes?: object;
  };
  return toInstance(
    { inputs: Object.fromEntries(testCase.inputs ?? []), nodes: nodes ?? {} },
    LaunchRequest
  );
}

/** How a run with no open case ended. */
function outcomeOf(results: TestResult[]): TestRunStatus {
  return results.every(({ status }) => status === "passed")
    ? "passed"
    : "failed";
}

/**
 * Ends a run all of whose cases have a verdict; one still running, or
 * already ended or stopped, is left alone.
 */
async function closeIfDone(_id: string) {
  const stored = await mongo.testRuns.findOne({ _id, status: "running" });
  if (!stored) {
    return;
  }
  const { results } = toInstance(stored, TestRun);
  if (results.some(({ status }) => status === "running")) {
    return;
  }
  await mongo.testRuns.updateOne(
    // a case set back to running meanwhile keeps the run open
    {
      _id,
      status: "running",
      results: { $not: { $elemMatch: { status: "running" } } },
    },
    { $set: { status: outcomeOf(results), finishedAt: new Date() } }
  );
}

/** Gives the case of the Launch its verdict, if it still waits for one. */
async function settle(
  run: string,
  launch: string,
  verdict: Partial<TestResult>
) {
  const changes = Object.fromEntries(
    Object.entries(
      plainResult(new TestResult({ ...verdict, finishedAt: new Date() }))
    ).map(([key, value]) => [`results.$.${key}`, value])
  );
  const { modifiedCount } = await mongo.testRuns.updateOne(
    { _id: run, results: { $elemMatch: { launch, status: "running" } } },
    { $set: changes }
  );
  return modifiedCount > 0;
}

/**
 * The Draft of the Project that a run names by its `_id`, "<prefix>/<slug>"
 * or "<slug>"; NotFoundError when the Project has none there.
 */
async function draftToTest(project: string, id: string): Promise<DeployDraft> {
  const parts = id.split("/");
  if (parts.length > 2 || parts.some((part) => !part)) {
    throw new NotFoundError(`Draft ${id} is not found`);
  }
  const [slug, prefix] = parts.reverse();
  return await draftOf(project, { prefix: prefix ?? null, slug });
}

/** Whether the Project still has the Draft, saved again or not. */
async function draftStillThere(project: string, { prefix, slug }: DeployDraft) {
  try {
    await draftOf(project, { prefix, slug });
    return true;
  } catch (e) {
    if (e instanceof NotFoundError) {
      return false;
    }
    throw e;
  }
}

/**
 * Starts a Test Run of a Project the user may launch: every Test Case, or the
 * one named, which makes a partial run. Its target is the saved Project, or
 * the Deploy Draft the request names: then each Launch runs the Draft's frozen
 * pipeline, canvas values and Environment as a call of its Deploy would, with
 * the Draft's strict inputs (ADR 0037), and the run records the Draft's
 * address and `draftedAt`.
 *
 * The run works on a copy of the cases. A case that doesn't fit the target's
 * pipeline fails at once with the reasons; each other one gets a Launch with
 * its inputs, marked `calledVia: "test"`, in the Project's Scope. The Launches
 * start before this returns; their ends give the verdicts (`recordTestResult`).
 * A target runs one Test Run at a time: a second one is a ConflictError.
 */
export async function startTestRun(
  currentUser: User,
  projectId: string,
  request: StartTestRun = {}
): Promise<TestRun> {
  const project = await loadProject(currentUser, projectId, "launch", {
    _id: 1,
    title: 1,
    pipeline: 1,
    launchRequest: 1,
    environment: 1,
  });
  const draft = request.draft
    ? await draftToTest(projectId, request.draft)
    : null;
  const target = draft ? draftTarget(draft._id) : CANVAS_TARGET;
  const pipeline: Pipeline = draft ? draft.pipeline : project.pipeline;
  // before the cases are read: one saved after this is newer than the run,
  // which the publish gate then takes as stale (ADR 0040)
  const now = new Date();
  const cases = toModels(
    await mongo.testCases
      .find({
        project: projectId,
        ...(request.case ? { _id: request.case } : {}),
      })
      .sort({ _id: -1 })
      .toArray(),
    TestCase
  );
  if (cases.length === 0) {
    if (request.case) {
      throw new NotFoundError();
    }
    throw new DataError("This project has no test cases to run");
  }

  // a target runs one Test Run at a time, also one that would end at once
  if (
    await mongo.testRuns.findOne(
      { project: projectId, target, status: "running" },
      { projection: { _id: 1 } }
    )
  ) {
    throw new ConflictError(RUN_IN_PROGRESS);
  }

  const deleted = await deletedAssetProblems(cases);
  const results = cases.map((testCase) => {
    const { _id, name, inputs = new Map(), checks = [] } = testCase;
    const problems = [
      ...fitProblems(pipeline, inputs, checks),
      ...(deleted.get(_id) ?? []),
    ];
    return new TestResult({
      case: _id,
      name,
      inputs,
      checks,
      ...(problems.length > 0
        ? { status: "failed", problems, finishedAt: now }
        : // recorded before it starts, so its end always finds its case
          { status: "running", launch: sid() }),
    });
  });
  const open = results.filter(({ status }) => status === "running");
  const testRun = new TestRun({
    _id: ulid(),
    project: projectId,
    target,
    ...(draft && {
      draft: new TestRunDraft({
        prefix: draft.prefix || null,
        slug: draft.slug,
        draftedAt: draft.draftedAt,
      }),
    }),
    full: !request.case,
    status: open.length > 0 ? "running" : "failed",
    startedAt: now,
    startedBy: new User({ _id: currentUser._id }),
    ...(open.length > 0 ? {} : { finishedAt: now }),
    outputTypes: new Map(
      [...(pipeline?.outputs ?? [])].map(([key, { type }]) => [key, type])
    ),
    results,
  });
  try {
    await mongo.testRuns.insertOne(toPlain(testRun) as { _id: string });
  } catch (e) {
    throw runConflict(e);
  }

  // a Draft discarded or published since it was read took its runs with it:
  // this one would be left behind
  if (draft && !(await draftStillThere(projectId, draft))) {
    await mongo.testRuns.deleteOne({ _id: testRun._id });
    throw new NotFoundError(`Draft ${draft._id} is not found`);
  }

  await pruneTestRuns(projectId, target);

  const scope = await projectScope(projectId);
  const byCase = new Map(cases.map((testCase) => [testCase._id, testCase]));
  const unstarted = new Set(open.map((result) => result.case));
  for (const result of open) {
    // stopped while its Launches were starting: the rest never start
    if (!(await isRunning(testRun._id))) {
      break;
    }
    try {
      const testCase = byCase.get(result.case);
      if (draft) {
        await launchDraftCase(currentUser, draft, testCase, result.launch);
      } else {
        await launchCase(currentUser, project, testCase, {
          id: result.launch,
          scope,
        });
      }
      unstarted.delete(result.case);
    } catch (e) {
      logger.error(e, `Can't start the launch of test case ${result.case}`);
      await settle(testRun._id, result.launch, {
        status: "failed",
        error: startError(e),
      });
      // it may have got as far as its live state
      await interruptLaunches([result.launch]);
    }
  }
  // a result names only a Launch that exists
  for (const testCase of unstarted) {
    await mongo.testRuns.updateOne(
      { _id: testRun._id, results: { $elemMatch: { case: testCase } } },
      { $unset: { "results.$.launch": "" } }
    );
  }
  await closeIfDone(testRun._id);

  // a stop that came while a Launch was starting missed that Launch
  const stored = await mongo.testRuns.findOne(
    { _id: testRun._id },
    { projection: { outputTypes: 0 } }
  );
  const current = stored
    ? toInstance(stored, TestRun)
    : new TestRun({ ...testRun, outputTypes: undefined });
  if (current.status === "stopped") {
    await interruptLaunches(current.results.map(({ launch }) => launch));
  }
  return current;
}

/**
 * Why a Launch could not start, for the result: the message of an error meant
 * for users, else no detail, which the log has.
 */
function startError(e: unknown) {
  return e instanceof DataError || e instanceof UserError
    ? `The launch could not start: ${e.message}`
    : "The launch could not start";
}

async function isRunning(_id: string) {
  const running = await mongo.testRuns.findOne(
    { _id, status: "running" },
    { projection: { _id: 1 } }
  );
  return !!running;
}

/**
 * Deletes the ended Test Runs of a target beyond the newest `keep` runs,
 * keeping the one the publish gate reads. A failure is logged: the next run
 * prunes again.
 */
export async function pruneTestRuns(
  project: string,
  target: string,
  keep = KEPT_TEST_RUNS
) {
  try {
    const old = await mongo.testRuns
      .find<{ _id: string; full: boolean; status: string }>(
        { project, target },
        { projection: { _id: 1, full: 1, status: 1 } }
      )
      .sort({ _id: -1 })
      .toArray();
    // the publish gate reads the newest full run that wasn't stopped (ADR
    // 0040): later single-case or stopped runs never push it out
    const verdict = old.find(
      ({ full, status }) => full && status !== "stopped"
    );
    const pruned = old
      .slice(keep)
      .filter(({ _id }) => _id !== verdict?._id)
      .map(({ _id }) => _id);
    if (pruned.length > 0) {
      await mongo.testRuns.deleteMany({
        _id: { $in: pruned },
        status: { $ne: "running" },
      });
    }
  } catch (e) {
    logger.error(e, `Can't prune the test runs of project ${project}`);
  }
}

async function launchCase(
  currentUser: User,
  project: Project,
  testCase: TestCase,
  { id, scope }: { id: string; scope?: RunScope }
) {
  const { _id, title, createdBy, pipeline, environment } = project;
  await run(
    {
      launchedBy: new User({ _id: currentUser._id }),
      project: new Project({ _id, title, createdBy }),
      pipeline,
      launchRequest: caseLaunchRequest(project, testCase),
      environment,
      scope,
      calledVia: "test",
      // the Tests tab polls the run; the launcher's lists need no event
      options: new LaunchOptions({ notify: false }),
      comment: `Test case "${testCase.name}"`,
    },
    { id }
  );
}

/**
 * Launches a case on a Draft as its Deploy would be called: the case's inputs
 * over the Draft's frozen request. The Launch names no Deploy, so the Deploy's
 * launches never count it.
 */
async function launchDraftCase(
  currentUser: User,
  draft: DeployDraft,
  testCase: TestCase,
  id: string
) {
  await launchDeploy(
    toInstance(toPlain(draft), Deploy),
    { inputs: Object.fromEntries(testCase.inputs ?? []) },
    currentUser,
    {
      comment: `Test case "${testCase.name}" on the draft ${draft._id}`,
      via: "test",
      notify: false,
      id,
    }
  );
}

/**
 * A page of the Test Runs of a Project the user may view, newest first. Each
 * result holds only its case, name, status, Launch and end: a run read alone has
 * the rest. A page shorter than its size is the last one (ADR 0028).
 */
export async function listTestRuns(
  currentUser: User,
  project: string,
  { cursor, limit = PAGE_SIZE, target }: TestRunsQuery = {}
): Promise<TestRun[]> {
  await loadProject(currentUser, project, "view");

  return toModels(
    await mongo.testRuns
      .find(
        {
          project,
          ...(target ? { target } : {}),
          ...(cursor ? { _id: { $lt: cursor } } : {}),
        },
        {
          projection: {
            "results.inputs": 0,
            "results.checks": 0,
            "results.checkResults": 0,
            "results.error": 0,
            "results.problems": 0,
            outputTypes: 0,
          },
        }
      )
      .sort({ _id: -1 })
      .limit(limit)
      .toArray(),
    TestRun
  );
}

/** A Test Run of a Project the user may view, with every result in full. */
export async function getTestRun(
  currentUser: User,
  project: string,
  _id: string
): Promise<TestRun> {
  await loadProject(currentUser, project, "view");

  const stored = await mongo.testRuns.findOne(
    { _id, project },
    // kept for judging the Checks, not part of the answer
    { projection: { outputTypes: 0 } }
  );
  if (!stored) {
    throw new NotFoundError();
  }
  return toInstance(stored, TestRun);
}

async function interruptLaunches(launches: (string | undefined)[]) {
  for (const launch of launches) {
    if (!launch) {
      continue;
    }
    try {
      // one that already ended stays as it ended
      await interrupt(launch, "user");
    } catch (e) {
      logger.error(e, `Can't interrupt test launch ${launch}`);
    }
  }
}

/**
 * Stops a running Test Run of a Project the user may launch: its open cases
 * become `stopped` and their Launches are interrupted. A stopped run never
 * satisfies the gate. A run that already ended is returned as it is.
 */
export async function stopTestRun(
  currentUser: User,
  project: string,
  _id: string
): Promise<TestRun> {
  await loadProject(currentUser, project, "launch");

  const now = new Date();
  const stopped = await mongo.testRuns.findOneAndUpdate(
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
      // the Launches to interrupt are the ones that were open
      returnDocument: "before",
    }
  );
  if (stopped) {
    const before = toInstance(stopped, TestRun);
    await interruptLaunches(
      before.results
        .filter(({ status }) => status === "running")
        .map(({ launch }) => launch)
    );
  }
  return await getTestRun(currentUser, project, _id);
}

/**
 * Gives the Test Case that a Launch ran its verdict, once the Launch ended
 * with `status` (read from the stored Launch when absent): passed when it is
 * `done` and every Check holds on its outputs. It is safe to repeat: a case
 * that has its verdict, or was stopped, keeps it. A result that can't be read
 * throws, for the caller to try again, and fails the case on its last attempt.
 */
export async function recordTestResult(
  launch: string,
  status?: LaunchRunStatus,
  // the caller won't try again: a result that can't be read fails the case
  { lastAttempt = false }: { lastAttempt?: boolean } = {}
): Promise<RecordedResult> {
  const stored = await mongo.testRuns.findOne(
    { "results.launch": launch },
    { projection: { _id: 1, outputTypes: 1, results: 1 } }
  );
  if (!stored) {
    return "ignored";
  }
  const testRun = toInstance(stored, TestRun);
  const result = testRun.results.find((r) => r.launch === launch);
  if (result?.status !== "running") {
    return "ignored";
  }
  const ended = status ?? (await storedStatuses([launch])).get(launch)?.status;
  if (!ended) {
    return "running";
  }

  let errors: string[];
  let outputs: Map<string, unknown>;
  try {
    ({ errors, outputs } = await state(launch));
  } catch (e) {
    if (!lastAttempt) {
      throw e;
    }
    logger.error(e, `Can't read the result of test launch ${launch}`);
    const settled = await settle(testRun._id, launch, {
      status: "failed",
      error: "The launch result could not be read",
    });
    await closeIfDone(testRun._id);
    return settled ? "recorded" : "ignored";
  }
  const checkResults = evaluateChecks(
    testRun.outputTypes ?? new Map(),
    result.checks ?? [],
    outputs ?? new Map()
  );
  const passed =
    ended === "done" && checkResults.every((check) => check.passed);
  const error =
    ended === "interrupted"
      ? "The launch was interrupted"
      : ended === "error"
        ? errors?.join("\n") || "The launch failed"
        : undefined;
  const settled = await settle(testRun._id, launch, {
    status: passed ? "passed" : "failed",
    checkResults,
    ...(error ? { error } : {}),
  });
  await closeIfDone(testRun._id);
  return settled ? "recorded" : "ignored";
}

/**
 * Ends what the ends of Launches missed in the running Test Runs, so none
 * stays running for ever: plans the verdict of a case whose Launch ended (or
 * was interrupted with no run recorded), and fails a case whose Launch is
 * gone or stalled once the run is older than a grace. A Launch that never
 * ends is ended by the sweep of Launches, after which its case gets its
 * verdict here.
 */
export async function sweepTestRuns(now = Date.now()) {
  const runs = toModels(
    await mongo.testRuns
      .find(
        { status: "running" },
        { projection: { _id: 1, startedAt: 1, results: 1 } }
      )
      .toArray(),
    TestRun
  );
  let planned = 0;
  let lost = 0;
  for (const testRun of runs) {
    const open = testRun.results
      .filter(({ status, launch }) => status === "running" && launch)
      .map(({ launch }) => launch);
    const ended = await storedStatuses(open);
    const existing = toModels(
      await mongo.launches
        .find(
          { _id: { $in: open } },
          { projection: { _id: 1, launchedAt: 1, startedAt: 1 } }
        )
        .toArray(),
      Launch
    );
    const unended = existing.filter(({ _id }) => !ended.has(_id));
    const live = await resolveLaunchStatuses(unended, now);
    const old = now - testRun.startedAt.getTime() > LOST_LAUNCH_GRACE_MS;
    const fail = async (launch: string, error: string) => {
      await settle(testRun._id, launch, { status: "failed", error });
      lost++;
    };
    for (const launch of open) {
      const status = ended.get(launch)?.status ?? live.get(launch)?.status;
      if (status === "done" || status === "error" || status === "interrupted") {
        planTestResult(launch, status);
        planned++;
      } else if (!existing.some(({ _id }) => _id === launch)) {
        if (old) {
          await fail(launch, "The launch was lost");
        }
      } else if (status === "stalled" && old) {
        await fail(launch, "The launch stalled");
      }
    }
    await closeIfDone(testRun._id);
  }
  return { planned, lost };
}
