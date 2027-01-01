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
import { ulid } from "ulid";
import { createLogger } from "utils/logger";
import { toModels } from "utils/models";
import { sid } from "utils/string";
import { keepTestRuns } from "packages/settings/launch-settings";
import { deletedAssetProblems } from "./assets";
import { evaluateChecks } from "./evaluate";
import { fitProblems } from "./fit";
import { testRunStore } from "./mongo-run-store";

const logger = createLogger("test-runs");

const PAGE_SIZE = 20;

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
  if (await testRunStore.hasRunning({ project: projectId, target })) {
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
  if (!(await testRunStore.add(testRun))) {
    throw new ConflictError(RUN_IN_PROGRESS);
  }

  // a Draft discarded or published since it was read took its runs with it:
  // this one would be left behind
  if (draft && !(await draftStillThere(projectId, draft))) {
    await testRunStore.remove(testRun._id);
    throw new NotFoundError(`Draft ${draft._id} is not found`);
  }

  await pruneTestRuns(projectId, target);

  const scope = await projectScope(projectId);
  const byCase = new Map(cases.map((testCase) => [testCase._id, testCase]));
  const unstarted = new Set(open.map((result) => result.case));
  for (const result of open) {
    // stopped while its Launches were starting: the rest never start
    if (!(await testRunStore.isRunning(testRun._id))) {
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
      await testRunStore.settle(testRun._id, result.launch, {
        status: "failed",
        error: startError(e),
      });
      // it may have got as far as its live state
      await interruptLaunches([result.launch]);
    }
  }
  // a result names only a Launch that exists
  await testRunStore.forgetLaunches(testRun._id, [...unstarted]);

  // a stop that came while a Launch was starting missed that Launch
  const current =
    (await testRunStore.get(testRun._id)) ??
    new TestRun({ ...testRun, outputTypes: undefined });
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

/**
 * Deletes the ended Test Runs of a target beyond the newest ones the "Keep
 * test runs" setting keeps (`keep`, when given), keeping the one the publish
 * gate reads. A failure is logged: the next run prunes again.
 */
export async function pruneTestRuns(
  project: string,
  target: string,
  keep?: number
) {
  try {
    await testRunStore.prune(
      { project, target },
      keep ?? (await keepTestRuns())
    );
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

  return await testRunStore.list({ project, target, cursor, limit });
}

/** A Test Run of a Project the user may view, with every result in full. */
export async function getTestRun(
  currentUser: User,
  project: string,
  _id: string
): Promise<TestRun> {
  await loadProject(currentUser, project, "view");

  const testRun = await testRunStore.get(_id, project);
  if (!testRun) {
    throw new NotFoundError();
  }
  return testRun;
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

  const open = await testRunStore.stop(_id, project);
  await interruptLaunches((open ?? []).map(({ launch }) => launch));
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
  const testRun = await testRunStore.ofLaunch(launch);
  const result = testRun?.results.find((r) => r.launch === launch);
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
    const settled = await testRunStore.settle(testRun._id, launch, {
      status: "failed",
      error: "The launch result could not be read",
    });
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
  const settled = await testRunStore.settle(testRun._id, launch, {
    status: passed ? "passed" : "failed",
    checkResults,
    ...(error ? { error } : {}),
  });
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
  const runs = await testRunStore.listRunning();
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
      await testRunStore.settle(testRun._id, launch, {
        status: "failed",
        error,
      });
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
    await testRunStore.close(testRun._id);
  }
  return { planned, lost };
}
