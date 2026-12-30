import "../../helpers/live-state";
import { MongoServerError } from "mongodb";
import { Deploy } from "models/deploy";
import { DeployDraft } from "models/deploy-draft";
import { User } from "models/user";
import { ConflictError, DataError, NotFoundError } from "types/errors";
import { S3_BASE_URL } from "consts/s3";
import { ASSETS_BUCKET_NAME } from "consts/storage";
import { toInstance, toPlain } from "utils/transform";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { httpProjectFixture } from "../../fixtures/http";
import { launchRequestFixture, pipelineFixture } from "../../fixtures/pipeline";
import { StoredTestRun, storeTestRuns } from "../../helpers/test-run-store";

const doubles = vi.hoisted(() => ({
  projects: { findOne: vi.fn() },
  testCases: { find: vi.fn() },
  assets: { find: vi.fn() },
  testCasesCursor: { sort: vi.fn(), toArray: vi.fn() },
  testRuns: {
    insertOne: vi.fn(),
    findOne: vi.fn(),
    find: vi.fn(),
    updateOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    deleteOne: vi.fn(),
    deleteMany: vi.fn(),
    aggregate: vi.fn(),
  },
  settings: { findOne: vi.fn() },
  redis: { publish: vi.fn(), duplicate: vi.fn() },
  launches: { find: vi.fn() },
  run: vi.fn(),
  interrupt: vi.fn(),
  state: vi.fn(),
  storedStatuses: vi.fn(),
  resolveLaunchStatuses: vi.fn(),
  planTestResult: vi.fn(),
  projectScope: vi.fn(),
  draftOf: vi.fn(),
  launchDeploy: vi.fn(),
  sid: vi.fn(),
  ulid: vi.fn(),
}));

vi.mock("app/mongo", () => ({
  default: {
    projects: doubles.projects,
    testCases: doubles.testCases,
    assets: doubles.assets,
    testRuns: doubles.testRuns,
    launches: doubles.launches,
    settings: doubles.settings,
  },
}));
vi.mock("app/redis", () => ({ default: doubles.redis }));
vi.mock("packages/launches/launching", () => ({
  run: doubles.run,
  interrupt: doubles.interrupt,
  state: doubles.state,
}));
vi.mock("packages/launches/launch-status", () => ({
  storedStatuses: doubles.storedStatuses,
  resolveLaunchStatuses: doubles.resolveLaunchStatuses,
}));
vi.mock("packages/launches/test-result", () => ({
  planTestResult: doubles.planTestResult,
}));
vi.mock("packages/projects/project-scope", () => ({
  projectScope: doubles.projectScope,
}));
vi.mock("packages/deploy/drafts", () => ({ draftOf: doubles.draftOf }));
vi.mock("packages/deploy/launch", () => ({ launch: doubles.launchDeploy }));
vi.mock("utils/string", () => ({ sid: doubles.sid }));
vi.mock("ulid", () => ({ ulid: doubles.ulid }));

const {
  countTestRunsBeyond,
  deleteDraftTestRuns,
  deleteProjectTestRuns,
  pruneTestRunsBeyond,
} = await import("packages/tests/run-store");
const {
  getTestRun,
  listTestRuns,
  pruneTestRuns,
  recordTestResult,
  startTestRun,
  stopTestRun,
  sweepTestRuns,
} = await import("packages/tests/test-runs");

const NOW = new Date("2026-01-02T03:04:05.000Z");
const MINUTE = 60_000;
const PROJECT = "project-http";
const CASE_A = "01J0000000000000000000000A";
const CASE_B = "01J0000000000000000000000B";
const RUN_ID = "01J00000000000000000000RUN";
const OWNER = new User({ _id: "owner-user" });

let project: ReturnType<typeof httpProjectFixture>;
let runs: Map<string, StoredTestRun>;

function testCase(_id: string, changes: object = {}) {
  return {
    _id,
    project: PROJECT,
    name: `Case ${_id.slice(-1)}`,
    inputs: { enabled: false, count: 0 },
    checks: [{ output: "result", kind: "produced" }],
    ...changes,
  };
}

function openResult(letter: string, changes: object = {}) {
  return {
    case: `case-${letter}`,
    name: `Case ${letter}`,
    inputs: { enabled: true },
    checks: [{ output: "result", kind: "equals", expected: '{"a":1}' }],
    launch: `launch-${letter}`,
    status: "running",
    ...changes,
  };
}

function storedRun(changes: object = {}) {
  return {
    _id: RUN_ID,
    project: PROJECT,
    target: "canvas",
    full: true,
    status: "running",
    startedAt: NOW,
    startedBy: { _id: "owner-user" },
    outputTypes: { result: "json" },
    results: [openResult("a")],
    ...changes,
  };
}

function seed(...documents: object[]) {
  runs = storeTestRuns(doubles.testRuns, ...documents);
}

function hasCases(...cases: object[]) {
  doubles.testCasesCursor.toArray.mockResolvedValue(cases);
}

function interrupted() {
  return doubles.interrupt.mock.calls;
}

beforeEach(() => {
  Object.values(doubles.testRuns).forEach((mock) => mock.mockReset());
  for (const mock of [
    doubles.projects.findOne,
    doubles.testCases.find,
    doubles.assets.find,
    doubles.testCasesCursor.sort,
    doubles.testCasesCursor.toArray,
    doubles.settings.findOne,
    doubles.launches.find,
    doubles.run,
    doubles.interrupt,
    doubles.state,
    doubles.storedStatuses,
    doubles.resolveLaunchStatuses,
    doubles.planTestResult,
    doubles.projectScope,
    doubles.draftOf,
    doubles.launchDeploy,
    doubles.sid,
    doubles.ulid,
  ]) {
    mock.mockReset();
  }
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);

  project = httpProjectFixture();
  doubles.projects.findOne.mockImplementation(async () =>
    structuredClone(project)
  );
  doubles.testCases.find.mockReturnValue(doubles.testCasesCursor);
  doubles.testCasesCursor.sort.mockReturnValue(doubles.testCasesCursor);
  hasCases();
  doubles.launches.find.mockReturnValue({ toArray: async () => [] });
  doubles.storedStatuses.mockResolvedValue(new Map());
  doubles.resolveLaunchStatuses.mockResolvedValue(new Map());
  doubles.state.mockResolvedValue({
    errors: [],
    outputs: new Map([["result", { a: 1 }]]),
  });
  doubles.projectScope.mockResolvedValue(undefined);
  // nothing stored: the default is kept
  doubles.settings.findOne.mockResolvedValue(null);
  doubles.ulid.mockReturnValue(RUN_ID);
  let launches = 0;
  doubles.sid.mockImplementation(() => `launch-${++launches}`);
  seed();
});

describe("startTestRun", () => {
  it("stores a full run of every case and starts their launches", async () => {
    hasCases(testCase(CASE_B), testCase(CASE_A));

    const run = await startTestRun(OWNER, PROJECT);

    const expected = {
      _id: RUN_ID,
      project: PROJECT,
      target: "canvas",
      full: true,
      status: "running",
      startedAt: NOW,
      startedBy: { _id: "owner-user" },
      outputTypes: { result: "json" },
      results: [
        {
          case: CASE_B,
          name: "Case B",
          inputs: { enabled: false, count: 0 },
          checks: [{ output: "result", kind: "produced" }],
          status: "running",
          launch: "launch-1",
        },
        {
          case: CASE_A,
          name: "Case A",
          inputs: { enabled: false, count: 0 },
          checks: [{ output: "result", kind: "produced" }],
          status: "running",
          launch: "launch-2",
        },
      ],
    };
    expect(runs.get(RUN_ID)).toEqual(expected);
    // the output types are kept for judging, not answered
    expect(toPlain(run)).toEqual({ ...expected, outputTypes: undefined });
    expect(doubles.testCases.find).toHaveBeenCalledExactlyOnceWith({
      project: PROJECT,
    });
    expect(doubles.run.mock.calls.map(([, preset]) => preset)).toEqual([
      { id: "launch-1" },
      { id: "launch-2" },
    ]);
  });

  it("starts a launch with exactly the case's inputs and the canvas Node values", async () => {
    Object.assign(project.launchRequest, { inclusive: ["echo_node"] });
    Object.assign(project, { environment: { KEY: "value" } });
    hasCases(testCase(CASE_A, { inputs: { enabled: true } }));
    doubles.projectScope.mockResolvedValue({ id: "scope-a" });

    await startTestRun(OWNER, PROJECT);

    const [launch] = doubles.run.mock.calls[0];
    expect(toPlain(launch.launchRequest)).toEqual({
      inputs: { enabled: true },
      nodes: project.launchRequest.nodes,
    });
    expect(launch).toMatchObject({
      launchedBy: { _id: "owner-user" },
      project: {
        _id: PROJECT,
        title: "Contract project",
        createdBy: { _id: "owner-user" },
      },
      calledVia: "test",
      scope: { id: "scope-a" },
      options: { notify: false },
      comment: 'Test case "Case A"',
    });
    expect([...launch.pipeline.nodes.keys()]).toEqual(["echo_node"]);
    expect(launch).toHaveProperty("environment");
    expect(doubles.projectScope).toHaveBeenCalledExactlyOnceWith(PROJECT);
  });

  it("runs only the named case, as a partial run", async () => {
    hasCases(testCase(CASE_A));

    const run = await startTestRun(OWNER, PROJECT, { case: CASE_A });

    expect(run.full).toBe(false);
    expect(run.results.map((result) => result.case)).toEqual([CASE_A]);
    expect(doubles.testCases.find).toHaveBeenCalledExactlyOnceWith({
      project: PROJECT,
      _id: CASE_A,
    });
  });

  it.each([
    {
      kind: "an unknown case",
      request: { case: CASE_A },
      error: NotFoundError,
    },
    { kind: "a project without cases", request: {}, error: DataError },
  ])("refuses $kind", async ({ request, error }) => {
    const start = startTestRun(OWNER, PROJECT, request);

    await expect(start).rejects.toBeInstanceOf(error);
    expect(runs.size).toBe(0);
    expect(doubles.run).not.toHaveBeenCalled();
  });

  it("fails a case that doesn't fit the pipeline and launches the others", async () => {
    hasCases(testCase(CASE_B, { inputs: { other: 1 } }), testCase(CASE_A));

    const run = await startTestRun(OWNER, PROJECT);

    expect(run.status).toBe("running");
    expect(runs.get(RUN_ID).results[0]).toMatchObject({
      case: CASE_B,
      status: "failed",
      problems: [
        'The pipeline has no input "other"',
        'Required input "enabled" has no value',
      ],
      finishedAt: NOW,
    });
    expect(runs.get(RUN_ID).results[0]).not.toHaveProperty("launch");
    expect(doubles.run).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      id: "launch-1",
    });
  });

  it("stores a run none of whose cases fit as failed, with no launch", async () => {
    hasCases(
      testCase(CASE_A, { checks: [{ output: "gone", kind: "produced" }] })
    );

    const run = await startTestRun(OWNER, PROJECT);

    expect(run).toMatchObject({ status: "failed", finishedAt: NOW });
    expect(runs.get(RUN_ID)).toMatchObject({
      status: "failed",
      finishedAt: NOW,
    });
    expect(doubles.run).not.toHaveBeenCalled();
  });

  it("fails a case whose launch can't start and starts the others", async () => {
    hasCases(testCase(CASE_B), testCase(CASE_A));
    doubles.run.mockRejectedValueOnce(new Error("redis down"));

    const run = await startTestRun(OWNER, PROJECT);

    expect(doubles.run).toHaveBeenCalledTimes(2);
    expect(run.status).toBe("running");
    expect(runs.get(RUN_ID).results).toEqual([
      expect.objectContaining({
        case: CASE_B,
        name: "Case B",
        inputs: { enabled: false, count: 0 },
        checks: [{ output: "result", kind: "produced" }],
        status: "failed",
        // an infrastructure error keeps its detail in the log
        error: "The launch could not start",
        finishedAt: NOW,
      }),
      expect.objectContaining({ case: CASE_A, status: "running" }),
    ]);
    // it names no launch, and what its start left is stopped
    expect(runs.get(RUN_ID).results[0]).not.toHaveProperty("launch");
    expect(interrupted()).toEqual([["launch-1", "user"]]);
  });

  it("tells why a launch was refused when the reason is meant for users", async () => {
    hasCases(testCase(CASE_A));
    doubles.run.mockRejectedValue(new DataError("The scope is not valid"));

    await startTestRun(OWNER, PROJECT);

    expect(runs.get(RUN_ID).results[0].error).toBe(
      "The launch could not start: The scope is not valid"
    );
  });

  it("refuses a run that would end at once while another is running", async () => {
    seed(storedRun({ _id: "running-run" }));
    hasCases(testCase(CASE_A, { inputs: { unknown: "x" } }));

    const start = startTestRun(OWNER, PROJECT);

    await expect(start).rejects.toBeInstanceOf(ConflictError);
    expect([...runs.keys()]).toEqual(["running-run"]);
  });

  it("fails a case whose input file was deleted from the assets", async () => {
    const kept = `${S3_BASE_URL}/${ASSETS_BUCKET_NAME}/kept.png`;
    const gone = `${S3_BASE_URL}/${ASSETS_BUCKET_NAME}/gone.png`;
    project.pipeline.inputs = {
      picture: { type: "image", title: "Picture", order: 1 },
    } as never;
    hasCases(
      testCase(CASE_B, { inputs: { picture: gone } }),
      testCase(CASE_A, { inputs: { picture: kept } })
    );
    doubles.assets.find.mockReturnValue({
      toArray: async () => [{ url: kept }],
    });

    await startTestRun(OWNER, PROJECT);

    expect(doubles.assets.find).toHaveBeenCalledExactlyOnceWith(
      { url: { $in: [gone, kept] } },
      { projection: { url: 1 } }
    );
    expect(runs.get(RUN_ID).results).toMatchObject([
      {
        case: CASE_B,
        status: "failed",
        problems: ['The file of input "picture" was deleted from the assets'],
      },
      { case: CASE_A, status: "running" },
    ]);
    expect(doubles.run).toHaveBeenCalledOnce();
  });

  it("asks nothing of the assets for files from elsewhere", async () => {
    project.pipeline.inputs = {
      picture: { type: "image", title: "Picture", order: 1 },
    } as never;
    hasCases(
      testCase(CASE_A, { inputs: { picture: "https://example.com/a.png" } })
    );

    const run = await startTestRun(OWNER, PROJECT);

    expect(doubles.assets.find).not.toHaveBeenCalled();
    expect(run.status).toBe("running");
  });

  it("closes the run as failed when no launch could start", async () => {
    hasCases(testCase(CASE_A));
    doubles.run.mockRejectedValue(new Error("redis down"));

    const run = await startTestRun(OWNER, PROJECT);

    expect(run).toMatchObject({ status: "failed", finishedAt: NOW });
  });

  it("answers a conflict while a run of the target is running", async () => {
    seed(storedRun({ _id: "01J00000000000000000000OLD" }));
    hasCases(testCase(CASE_A));

    const start = startTestRun(OWNER, PROJECT);

    await expect(start).rejects.toBeInstanceOf(ConflictError);
    expect(runs.has(RUN_ID)).toBe(false);
    expect(doubles.run).not.toHaveBeenCalled();
  });

  it("passes on a duplicate key of another index", async () => {
    const duplicate = new MongoServerError({
      message: "duplicate",
      code: 11000,
      keyPattern: { _id: 1 },
    });
    hasCases(testCase(CASE_A));
    doubles.testRuns.insertOne.mockRejectedValue(duplicate);

    const start = startTestRun(OWNER, PROJECT);

    await expect(start).rejects.toBe(duplicate);
    expect(doubles.run).not.toHaveBeenCalled();
  });

  it("starts no further launch of a run stopped while they were starting", async () => {
    hasCases(
      testCase(CASE_B),
      testCase(CASE_A),
      testCase("01J0000000000000000000000C", { inputs: {} })
    );
    doubles.run.mockImplementationOnce(async () => {
      await stopTestRun(OWNER, PROJECT, RUN_ID);
    });

    const run = await startTestRun(OWNER, PROJECT);

    expect(run.status).toBe("stopped");
    expect(doubles.run).toHaveBeenCalledOnce();
    // the launch that was starting when the stop came is interrupted
    expect(interrupted()).toContainEqual(["launch-1", "user"]);
    // the case that never started names no launch
    expect(runs.get(RUN_ID).results.map(({ launch }) => launch)).toEqual([
      "launch-1",
      undefined,
      undefined,
    ]);
    // the case that didn't fit has no launch to interrupt
    expect(interrupted().map(([launch]) => launch)).not.toContain(undefined);
  });
});

const DRAFT_ID = "owner-user/summarizer";
const DRAFT_TARGET = `draft:${DRAFT_ID}`;
const DRAFTED_AT = new Date("2025-12-31T00:00:00.000Z");

/** A Draft whose "result" is a text, unlike the saved Project's json. */
function draftDocument(changes: object = {}) {
  const pipeline = pipelineFixture();
  pipeline.outputs.result.type = "string";
  return {
    _id: DRAFT_ID,
    prefix: "owner-user",
    slug: "summarizer",
    draftedAt: DRAFTED_AT,
    strictInputs: true,
    pipeline,
    launchRequest: launchRequestFixture(),
    environment: { variables: { MODE: "draft" } },
    project: { _id: PROJECT, title: "Contract project" },
    ...changes,
  };
}

function hasDraft(changes: object = {}) {
  doubles.draftOf.mockResolvedValue(
    toInstance(draftDocument(changes), DeployDraft)
  );
}

describe("startTestRun against a Draft", () => {
  it.each([
    { id: DRAFT_ID, address: { prefix: "owner-user", slug: "summarizer" } },
    { id: "summarizer", address: { prefix: null, slug: "summarizer" } },
  ])("loads the Draft $id of the Project", async ({ id, address }) => {
    hasDraft();
    hasCases(testCase(CASE_A));

    await startTestRun(OWNER, PROJECT, { draft: id });

    expect(doubles.draftOf).toHaveBeenNthCalledWith(1, PROJECT, address);
  });

  it("leaves no run of a Draft discarded or published while the run started", async () => {
    hasDraft();
    hasCases(testCase(CASE_A));
    doubles.draftOf
      .mockResolvedValueOnce(toInstance(draftDocument(), DeployDraft))
      .mockRejectedValueOnce(new NotFoundError("gone"));

    const start = startTestRun(OWNER, PROJECT, { draft: DRAFT_ID });

    await expect(start).rejects.toBeInstanceOf(NotFoundError);
    expect(runs.size).toBe(0);
    expect(doubles.launchDeploy).not.toHaveBeenCalled();
  });

  it.each(["a/b/c", "a//b", "/summarizer", "owner-user/"])(
    "answers not found for the malformed id %s",
    async (draft) => {
      hasDraft();
      hasCases(testCase(CASE_A));

      const start = startTestRun(OWNER, PROJECT, { draft });

      await expect(start).rejects.toBeInstanceOf(NotFoundError);
      expect(doubles.draftOf).not.toHaveBeenCalled();
      expect(runs.size).toBe(0);
    }
  );

  it("starts nothing when the Project has no Draft there", async () => {
    doubles.draftOf.mockRejectedValue(new NotFoundError("Draft is not found"));
    hasCases(testCase(CASE_A));

    const start = startTestRun(OWNER, PROJECT, { draft: DRAFT_ID });

    await expect(start).rejects.toBeInstanceOf(NotFoundError);
    expect(runs.size).toBe(0);
    expect(doubles.launchDeploy).not.toHaveBeenCalled();
  });

  it.each([
    { id: DRAFT_ID, changes: {}, prefix: "owner-user" },
    {
      id: "summarizer",
      changes: { _id: "summarizer", prefix: "" },
      prefix: null,
    },
  ])(
    "records the target and the address of $id",
    async ({ id, changes, prefix }) => {
      hasDraft(changes);
      hasCases(testCase(CASE_A));

      await startTestRun(OWNER, PROJECT, { draft: id });

      expect(runs.get(RUN_ID)).toMatchObject({
        target: `draft:${id}`,
        draft: { prefix, slug: "summarizer", draftedAt: DRAFTED_AT },
        outputTypes: { result: "string" },
      });
    }
  );

  it("launches each case as a call of the Draft's Deploy with exactly its inputs", async () => {
    hasDraft();
    hasCases(testCase(CASE_A, { inputs: { enabled: true } }));

    await startTestRun(OWNER, PROJECT, { draft: DRAFT_ID });

    expect(doubles.run).not.toHaveBeenCalled();
    expect(doubles.launchDeploy).toHaveBeenCalledExactlyOnceWith(
      expect.any(Deploy),
      { inputs: { enabled: true } },
      OWNER,
      {
        comment: `Test case "Case A" on the draft ${DRAFT_ID}`,
        via: "test",
        notify: false,
        id: "launch-1",
      }
    );
    const [deploy] = doubles.launchDeploy.mock.calls[0];
    expect(toPlain(deploy)).toMatchObject({
      prefix: "owner-user",
      slug: "summarizer",
      strictInputs: true,
      launchRequest: launchRequestFixture(),
      environment: { variables: { MODE: "draft" } },
      project: { _id: PROJECT },
    });
  });

  it("fits the cases to the Draft's pipeline, not the saved Project's", async () => {
    const pipeline = pipelineFixture();
    delete (pipeline.inputs as Partial<typeof pipeline.inputs>).count;
    hasDraft({ pipeline });
    hasCases(testCase(CASE_A));

    const run = await startTestRun(OWNER, PROJECT, { draft: DRAFT_ID });

    expect(run.status).toBe("failed");
    expect(run.results[0].problems).toEqual([
      'The pipeline has no input "count"',
    ]);
    expect(doubles.launchDeploy).not.toHaveBeenCalled();
  });

  it("fails a case whose Draft launch can't start", async () => {
    hasDraft();
    hasCases(testCase(CASE_A));
    doubles.launchDeploy.mockRejectedValue(
      new DataError("The scope is not valid")
    );

    const run = await startTestRun(OWNER, PROJECT, { draft: DRAFT_ID });

    expect(run.status).toBe("failed");
    expect(runs.get(RUN_ID).results[0].error).toBe(
      "The launch could not start: The scope is not valid"
    );
    expect(interrupted()).toEqual([["launch-1", "user"]]);
  });

  it.each([
    { running: "canvas", request: { draft: DRAFT_ID } },
    { running: "draft:other-user/summarizer", request: { draft: DRAFT_ID } },
    { running: DRAFT_TARGET, request: {} },
  ])(
    "starts $request while a run of $running is running",
    async ({ running, request }) => {
      seed(storedRun({ _id: "running-run", target: running }));
      hasDraft();
      hasCases(testCase(CASE_A));

      const run = await startTestRun(OWNER, PROJECT, request);

      expect(run.status).toBe("running");
      expect(runs.size).toBe(2);
    }
  );

  it("answers a conflict while a run of the Draft is running", async () => {
    seed(storedRun({ _id: "running-run", target: DRAFT_TARGET }));
    hasDraft();
    hasCases(testCase(CASE_A));

    const start = startTestRun(OWNER, PROJECT, { draft: DRAFT_ID });

    await expect(start).rejects.toBeInstanceOf(ConflictError);
    expect(doubles.launchDeploy).not.toHaveBeenCalled();
  });

  it.each([
    { request: {}, pruned: "canvas-1", kept: "draft-1" },
    { request: { draft: DRAFT_ID }, pruned: "draft-1", kept: "canvas-1" },
  ])(
    "prunes only the runs of the target of $request",
    async ({ request, pruned, kept }) => {
      const ended = [1, 2, 3, 4, 5].flatMap((n) => [
        storedRun({ _id: `canvas-${n}`, status: "passed" }),
        storedRun({
          _id: `draft-${n}`,
          status: "passed",
          target: DRAFT_TARGET,
        }),
      ]);
      seed(...ended);
      hasDraft();
      hasCases(testCase(CASE_A));
      doubles.ulid.mockReturnValue("new-run");

      await startTestRun(OWNER, PROJECT, request);

      expect(runs.has(pruned)).toBe(false);
      expect(runs.has(kept)).toBe(true);
      expect(runs.size).toBe(10);
    }
  );
});

describe("kept Test Runs", () => {
  function endedRuns(count: number, changes: object = {}) {
    return Array.from({ length: count }, (_, i) =>
      storedRun({ _id: `run-${i + 1}`, status: "passed", ...changes })
    );
  }

  beforeEach(() => {
    hasCases(testCase(CASE_A));
    // newer than every seeded id
    doubles.ulid.mockReturnValue("run-9");
  });

  it.each([
    { before: 0, kept: ["run-9"] },
    {
      before: 4,
      kept: ["run-1", "run-2", "run-3", "run-4", "run-9"],
    },
    {
      before: 6,
      kept: ["run-3", "run-4", "run-5", "run-6", "run-9"],
    },
  ])(
    "keeps the newest five of a target after $before runs",
    async ({ before, kept }) => {
      seed(...endedRuns(before));

      await startTestRun(OWNER, PROJECT);

      expect([...runs.keys()].sort()).toEqual(kept);
    }
  );

  it.each([
    // beside the run that starts, the last verdict stays for the gate
    { keepTestRuns: 1, kept: ["run-4", "run-9"] },
    { keepTestRuns: 2, kept: ["run-4", "run-9"] },
    {
      keepTestRuns: 50,
      kept: ["run-1", "run-2", "run-3", "run-4", "run-9"],
    },
  ])(
    "prunes the target of a new run to the stored $keepTestRuns",
    async ({ keepTestRuns, kept }) => {
      doubles.settings.findOne.mockResolvedValue({
        _id: "launches",
        keepTestRuns,
      });
      seed(...endedRuns(4));

      await startTestRun(OWNER, PROJECT);

      expect([...runs.keys()].sort()).toEqual(kept);
    }
  );

  it("still starts the run when the setting can't be read", async () => {
    seed(...endedRuns(6));
    doubles.settings.findOne.mockRejectedValue(new Error("mongo down"));

    const run = await startTestRun(OWNER, PROJECT);

    expect(run.status).toBe("running");
    expect(runs.size).toBe(7);
  });

  // stopping the run in progress must leave the gate its last verdict
  it("keeps the last verdict while the only newer full run is in progress", async () => {
    doubles.settings.findOne.mockResolvedValue({
      _id: "launches",
      keepTestRuns: 1,
    });
    seed(...endedRuns(1));

    await startTestRun(OWNER, PROJECT);

    expect(runs.has("run-1")).toBe(true);
  });

  it("keeps the newest full run that wasn't stopped, which the publish gate reads", async () => {
    const [verdict, older, ...later] = endedRuns(6);
    seed(
      { ...verdict, full: true, status: "passed" },
      { ...older, full: true, status: "stopped" },
      ...later.map((run) => ({ ...run, full: false }))
    );

    await pruneTestRuns(PROJECT, "canvas", 3);

    expect([...runs.keys()].sort()).toEqual([
      "run-1",
      "run-4",
      "run-5",
      "run-6",
    ]);
  });

  it("never deletes a running run", async () => {
    const [oldest, ...others] = endedRuns(6);
    seed({ ...oldest, status: "running" }, ...others);

    await pruneTestRuns(PROJECT, "canvas", 3);

    // the three newest stay, and the oldest for being in progress
    expect([...runs.keys()].sort()).toEqual([
      "run-1",
      "run-4",
      "run-5",
      "run-6",
    ]);
  });

  it("leaves the runs of other targets and projects", async () => {
    seed(
      ...endedRuns(5),
      storedRun({ _id: "draft-run", status: "passed", target: "draft" }),
      storedRun({ _id: "other-run", status: "passed", project: "other" })
    );

    await startTestRun(OWNER, PROJECT);

    expect(runs.has("run-1")).toBe(false);
    expect(runs.has("draft-run")).toBe(true);
    expect(runs.has("other-run")).toBe(true);
  });

  it("still starts the run when older runs can't be deleted", async () => {
    seed(...endedRuns(6));
    doubles.testRuns.deleteMany.mockRejectedValue(new Error("mongo down"));

    const run = await startTestRun(OWNER, PROJECT);

    expect(run.status).toBe("running");
    expect(runs.get("run-9").status).toBe("running");
    expect(doubles.run).toHaveBeenCalledOnce();
  });
});

describe("keeping Test Runs across every target", () => {
  function targetRuns(owner: string, target: string) {
    return [1, 2, 3].map((n) =>
      storedRun({
        _id: `${owner}-${target}-${n}`,
        project: owner,
        target,
        status: "passed",
      })
    );
  }

  const everyTarget = () => [
    ...targetRuns(PROJECT, "canvas"),
    ...targetRuns(PROJECT, DRAFT_TARGET),
    ...targetRuns("other", "canvas"),
    ...targetRuns("other", DRAFT_TARGET),
  ];

  it.each([
    { keep: 1, deleted: 8 },
    { keep: 2, deleted: 4 },
    { keep: 3, deleted: 0 },
  ])(
    "deletes the $deleted runs it counted beyond $keep of each target",
    async ({ keep, deleted }) => {
      seed(...everyTarget());

      const counted = await countTestRunsBeyond(keep);
      const pruned = await pruneTestRunsBeyond(keep);

      expect({ counted, pruned, left: runs.size }).toEqual({
        counted: deleted,
        pruned: deleted,
        left: 12 - deleted,
      });
    }
  );

  it("keeps the newest runs of each target, whatever the others hold", async () => {
    seed(...everyTarget());

    await pruneTestRunsBeyond(1);

    expect([...runs.keys()].sort()).toEqual(
      [
        `other-canvas-3`,
        `other-${DRAFT_TARGET}-3`,
        `${PROJECT}-canvas-3`,
        `${PROJECT}-${DRAFT_TARGET}-3`,
      ].sort()
    );
  });

  it("keeps a running run and the run the publish gate reads", async () => {
    seed(
      storedRun({ _id: "run-1", status: "running", full: false }),
      storedRun({ _id: "run-2", status: "failed" }),
      storedRun({ _id: "run-3", status: "stopped" }),
      storedRun({ _id: "run-4", status: "passed", full: false }),
      storedRun({ _id: "run-5", status: "passed", full: false })
    );

    const counted = await countTestRunsBeyond(1);
    const pruned = await pruneTestRunsBeyond(1);

    expect({ counted, pruned }).toEqual({ counted: 2, pruned: 2 });
    expect([...runs.keys()]).toEqual(["run-1", "run-2", "run-5"]);
  });
});

describe("recordTestResult", () => {
  it.each([
    {
      kind: "a done launch whose Checks hold",
      status: "done" as const,
      output: { a: 1 },
      errors: [] as string[],
      result: "passed",
      error: undefined as string | undefined,
    },
    {
      kind: "a done launch with a failing Check",
      status: "done" as const,
      output: { a: 2 },
      errors: [],
      result: "failed",
      error: undefined,
    },
    {
      kind: "a failed launch",
      status: "error" as const,
      output: { a: 1 },
      errors: ["First", "Second"],
      result: "failed",
      error: "First\nSecond",
    },
    {
      kind: "a failed launch without errors",
      status: "error" as const,
      output: { a: 1 },
      errors: [],
      result: "failed",
      error: "The launch failed",
    },
    {
      kind: "an interrupted launch",
      status: "interrupted" as const,
      output: { a: 1 },
      errors: [],
      result: "failed",
      error: "The launch was interrupted",
    },
  ])(
    "gives $kind the verdict $result",
    async ({ status, output, errors, result, error }) => {
      seed(storedRun());
      doubles.state.mockResolvedValue({
        errors,
        outputs: new Map([["result", output]]),
      });

      const recorded = await recordTestResult("launch-a", status);

      const run = runs.get(RUN_ID);
      expect(recorded).toBe("recorded");
      expect(run.results[0]).toMatchObject({
        case: "case-a",
        name: "Case a",
        inputs: { enabled: true },
        checks: [{ output: "result", kind: "equals", expected: '{"a":1}' }],
        launch: "launch-a",
        status: result,
        finishedAt: NOW,
        checkResults: [
          {
            output: "result",
            kind: "equals",
            expected: '{"a":1}',
            actual: JSON.stringify(output),
          },
        ],
      });
      expect(run.results[0].error).toBe(error);
      expect(run).toMatchObject({ status: result, finishedAt: NOW });
    }
  );

  it("judges by the output types the run started with", async () => {
    seed(storedRun({ outputTypes: {} }));

    await recordTestResult("launch-a", "done");

    expect(runs.get(RUN_ID).results[0]).toMatchObject({
      status: "failed",
      checkResults: [{ output: "result", passed: false }],
    });
  });

  it("reads the stored status when none is given", async () => {
    seed(storedRun());
    doubles.storedStatuses.mockResolvedValue(
      new Map([["launch-a", { status: "done" }]])
    );

    const recorded = await recordTestResult("launch-a");

    expect(recorded).toBe("recorded");
    expect(runs.get(RUN_ID).status).toBe("passed");
    expect(doubles.storedStatuses).toHaveBeenCalledExactlyOnceWith([
      "launch-a",
    ]);
  });

  it("answers running for a launch that has not ended", async () => {
    seed(storedRun());

    const recorded = await recordTestResult("launch-a");

    expect(recorded).toBe("running");
    expect(runs.get(RUN_ID)).toEqual(storedRun());
  });

  it.each([
    { kind: "no run knows the launch", launch: "launch-x", status: "running" },
    { kind: "the case passed", launch: "launch-a", status: "passed" },
    { kind: "the case failed", launch: "launch-a", status: "failed" },
    { kind: "the case was stopped", launch: "launch-a", status: "stopped" },
  ])("ignores the end when $kind", async ({ launch, status }) => {
    const run = storedRun({ results: [openResult("a", { status })] });
    seed(run);

    const recorded = await recordTestResult(launch, "done");

    expect(recorded).toBe("ignored");
    expect(runs.get(RUN_ID)).toEqual(run);
    expect(doubles.state).not.toHaveBeenCalled();
  });

  it("leaves the run open while another case is running", async () => {
    seed(storedRun({ results: [openResult("a"), openResult("b")] }));

    await recordTestResult("launch-a", "done");

    const run = runs.get(RUN_ID);
    expect(run.status).toBe("running");
    expect(run).not.toHaveProperty("finishedAt");
    expect(run.results.map(({ status }) => status)).toEqual([
      "passed",
      "running",
    ]);
  });

  it.each([
    { other: "passed", outcome: "passed" },
    { other: "failed", outcome: "failed" },
  ])(
    "closes the run as $outcome after the last case when the other one $other",
    async ({ other, outcome }) => {
      seed(
        storedRun({
          results: [openResult("a", { status: other }), openResult("b")],
        })
      );

      await recordTestResult("launch-b", "done");

      expect(runs.get(RUN_ID)).toMatchObject({
        status: outcome,
        finishedAt: NOW,
      });
    }
  );

  it("changes nothing when it is repeated", async () => {
    seed(storedRun());
    await recordTestResult("launch-a", "done");
    const first = structuredClone(runs.get(RUN_ID));
    vi.advanceTimersByTime(MINUTE);

    const recorded = await recordTestResult("launch-a", "error");

    expect(recorded).toBe("ignored");
    expect(runs.get(RUN_ID)).toEqual(first);
  });

  it("keeps a case stopped while its verdict was being made", async () => {
    seed(storedRun());
    doubles.state.mockImplementation(async () => {
      await stopTestRun(OWNER, PROJECT, RUN_ID);
      return { errors: [], outputs: new Map() };
    });

    const recorded = await recordTestResult("launch-a", "done");

    expect(recorded).toBe("ignored");
    expect(runs.get(RUN_ID).status).toBe("stopped");
    expect(runs.get(RUN_ID).results[0].status).toBe("stopped");
  });
});

describe("stopTestRun", () => {
  const results = [
    openResult("a", { status: "passed" }),
    openResult("b"),
    openResult("c"),
  ];

  it("stops the run and its open cases and interrupts their launches", async () => {
    seed(storedRun({ results }));

    const run = await stopTestRun(OWNER, PROJECT, RUN_ID);

    expect(run).toMatchObject({ status: "stopped", finishedAt: NOW });
    expect(runs.get(RUN_ID).results.map(({ status }) => status)).toEqual([
      "passed",
      "stopped",
      "stopped",
    ]);
    expect(interrupted()).toEqual([
      ["launch-b", "user"],
      ["launch-c", "user"],
    ]);
  });

  it("stops the run when a launch can't be interrupted", async () => {
    seed(storedRun({ results }));
    doubles.interrupt.mockRejectedValueOnce(new Error("redis down"));

    const run = await stopTestRun(OWNER, PROJECT, RUN_ID);

    expect(run.status).toBe("stopped");
    expect(doubles.interrupt).toHaveBeenCalledTimes(2);
  });

  it.each(["passed", "failed", "stopped"])(
    "returns a %s run unchanged",
    async (status) => {
      const ended = storedRun({
        status,
        results: [openResult("a", { status })],
      });
      seed(ended);

      const run = await stopTestRun(OWNER, PROJECT, RUN_ID);

      expect(run.status).toBe(status);
      expect(runs.get(RUN_ID)).toEqual(ended);
      expect(doubles.interrupt).not.toHaveBeenCalled();
    }
  );

  it.each([
    { kind: "an unknown run", changes: { _id: "another-run" } },
    { kind: "a run of another project", changes: { project: "other" } },
  ])("answers not found for $kind", async ({ changes }) => {
    seed(storedRun(changes));

    const stop = stopTestRun(OWNER, PROJECT, RUN_ID);

    await expect(stop).rejects.toBeInstanceOf(NotFoundError);
    expect(doubles.interrupt).not.toHaveBeenCalled();
  });
});

describe("reading Test Runs", () => {
  function manyRuns(count: number) {
    return Array.from({ length: count }, (_, i) =>
      storedRun({
        _id: `run-${String(i + 1).padStart(2, "0")}`,
        status: "passed",
      })
    );
  }

  it.each([
    { query: {}, count: 20, first: "run-25", last: "run-06" },
    { query: { limit: 2 }, count: 2, first: "run-25", last: "run-24" },
    { query: { cursor: "run-03" }, count: 2, first: "run-02", last: "run-01" },
  ])(
    "lists $count runs newest first for $query",
    async ({ query, count, first, last }) => {
      seed(...manyRuns(25));

      const page = await listTestRuns(OWNER, PROJECT, query);

      expect(page).toHaveLength(count);
      expect(page[0]._id).toBe(first);
      expect(page.at(-1)._id).toBe(last);
    }
  );

  it("lists results without their heavy fields", async () => {
    seed(
      storedRun({
        results: [
          openResult("a", {
            status: "failed",
            checkResults: [{ output: "result", passed: false }],
            error: "Failed",
            problems: ["Problem"],
          }),
        ],
      })
    );

    const [run] = await listTestRuns(OWNER, PROJECT);

    expect(toPlain(run)).toEqual({
      _id: RUN_ID,
      project: PROJECT,
      target: "canvas",
      full: true,
      status: "running",
      startedAt: NOW,
      startedBy: { _id: "owner-user" },
      results: [
        {
          case: "case-a",
          name: "Case a",
          launch: "launch-a",
          status: "failed",
        },
      ],
    });
  });

  it.each([
    { target: "canvas", ids: ["canvas-run"] },
    { target: "draft:owner-user/summarizer", ids: ["draft-run"] },
    { target: undefined, ids: ["draft-run", "canvas-run"] },
  ])("lists the runs of target $target", async ({ target, ids }) => {
    seed(
      storedRun({ _id: "canvas-run" }),
      storedRun({ _id: "draft-run", target: "draft:owner-user/summarizer" })
    );

    const page = await listTestRuns(OWNER, PROJECT, { target });

    expect(page.map(({ _id }) => _id)).toEqual(ids);
  });

  it("returns a run with its results in full", async () => {
    seed(storedRun());

    const run = await getTestRun(OWNER, PROJECT, RUN_ID);

    expect(toPlain(run)).toEqual({ ...storedRun(), outputTypes: undefined });
  });

  it("answers not found for a run of another project", async () => {
    seed(storedRun({ project: "other" }));

    const read = getTestRun(OWNER, PROJECT, RUN_ID);

    await expect(read).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("a result that can't be read", () => {
  beforeEach(() => {
    seed(storedRun());
    doubles.state.mockRejectedValue(new Error("gone"));
  });

  it("is left for another attempt", async () => {
    const recording = recordTestResult("launch-a", "done");

    await expect(recording).rejects.toThrow("gone");
    expect(runs.get(RUN_ID).results[0].status).toBe("running");
  });

  it("fails the case on the last attempt", async () => {
    const recorded = await recordTestResult("launch-a", "done", {
      lastAttempt: true,
    });

    expect(recorded).toBe("recorded");
    expect(runs.get(RUN_ID)).toMatchObject({
      status: "failed",
      results: [
        { status: "failed", error: "The launch result could not be read" },
      ],
    });
  });
});

describe("sweepTestRuns", () => {
  const sweptAt = NOW.getTime();

  function startedAgo(ms: number, changes: object = {}) {
    return storedRun({ startedAt: new Date(sweptAt - ms), ...changes });
  }

  /** The Launches that exist, and what the live state says of those given. */
  function launchDocuments(ids: string[], live: Record<string, string> = {}) {
    doubles.launches.find.mockReturnValue({
      toArray: async () => ids.map((_id) => ({ _id, launchedAt: NOW })),
    });
    doubles.resolveLaunchStatuses.mockResolvedValue(
      new Map(Object.entries(live).map(([_id, status]) => [_id, { status }]))
    );
  }

  it("plans the verdict of a case whose launch ended", async () => {
    seed(startedAgo(MINUTE));
    doubles.storedStatuses.mockResolvedValue(
      new Map([["launch-a", { status: "error" }]])
    );

    const swept = await sweepTestRuns(sweptAt);

    expect(swept).toEqual({ planned: 1, lost: 0 });
    expect(doubles.planTestResult).toHaveBeenCalledExactlyOnceWith(
      "launch-a",
      "error"
    );
    expect(runs.get(RUN_ID).status).toBe("running");
  });

  it.each([
    { age: 5 * MINUTE + 1, documents: [], status: "failed", lost: 1 },
    { age: 5 * MINUTE, documents: [], status: "running", lost: 0 },
    { age: 60 * MINUTE, documents: ["launch-a"], status: "running", lost: 0 },
  ])(
    "leaves a case $status after $age ms with launch documents $documents",
    async ({ age, documents, status, lost }) => {
      seed(startedAgo(age));
      launchDocuments(documents);

      const swept = await sweepTestRuns(sweptAt);

      expect(swept).toEqual({ planned: 0, lost });
      expect(runs.get(RUN_ID).results[0].status).toBe(status);
      expect(runs.get(RUN_ID).status).toBe(status);
      expect(doubles.planTestResult).not.toHaveBeenCalled();
    }
  );

  it("plans the verdict of a launch interrupted with no run recorded", async () => {
    seed(startedAgo(MINUTE));
    launchDocuments(["launch-a"], { "launch-a": "interrupted" });

    const swept = await sweepTestRuns(sweptAt);

    expect(swept).toEqual({ planned: 1, lost: 0 });
    expect(doubles.planTestResult).toHaveBeenCalledExactlyOnceWith(
      "launch-a",
      "interrupted"
    );
  });

  it.each([
    { age: 5 * MINUTE + 1, status: "failed", lost: 1 },
    { age: 5 * MINUTE, status: "running", lost: 0 },
  ])(
    "leaves a case $status whose launch stalled, $age ms into the run",
    async ({ age, status, lost }) => {
      seed(startedAgo(age));
      launchDocuments(["launch-a"], { "launch-a": "stalled" });

      const swept = await sweepTestRuns(sweptAt);

      expect(swept).toEqual({ planned: 0, lost });
      expect(runs.get(RUN_ID).results[0]).toMatchObject({
        status,
        ...(lost ? { error: "The launch stalled" } : {}),
      });
    }
  );

  it("fails a lost case with its reason and closes the run", async () => {
    seed(
      startedAgo(10 * MINUTE, {
        results: [openResult("a", { status: "passed" }), openResult("b")],
      })
    );

    await sweepTestRuns(sweptAt);

    expect(runs.get(RUN_ID)).toMatchObject({
      status: "failed",
      finishedAt: NOW,
      results: [
        { status: "passed" },
        {
          case: "case-b",
          launch: "launch-b",
          status: "failed",
          error: "The launch was lost",
          finishedAt: NOW,
        },
      ],
    });
  });

  it("closes a running run with nothing left open", async () => {
    seed(
      startedAgo(MINUTE, {
        results: [openResult("a", { status: "passed" })],
      })
    );

    await sweepTestRuns(sweptAt);

    expect(runs.get(RUN_ID).status).toBe("passed");
  });

  it("leaves ended runs alone", async () => {
    const ended = startedAgo(60 * MINUTE, { status: "stopped" });
    seed(ended);

    const swept = await sweepTestRuns(sweptAt);

    expect(swept).toEqual({ planned: 0, lost: 0 });
    expect(runs.get(RUN_ID)).toEqual(ended);
  });
});

describe("deleteProjectTestRuns", () => {
  it("deletes only the runs of the project", async () => {
    seed(storedRun(), storedRun({ _id: "other-run", project: "other" }));

    await deleteProjectTestRuns(PROJECT);

    expect([...runs.keys()]).toEqual(["other-run"]);
  });
});

describe("deleteDraftTestRuns", () => {
  it("deletes every run of the Draft, also a running one, and no other", async () => {
    const target = "draft:owner-user/summarizer";
    seed(
      storedRun({ _id: "draft-running", target }),
      storedRun({ _id: "draft-ended", target, status: "passed" }),
      storedRun({ _id: "canvas-run" }),
      storedRun({ _id: "other-draft", target: "draft:summarizer" }),
      storedRun({ _id: "other-project", target, project: "other" })
    );

    await deleteDraftTestRuns(PROJECT, "owner-user/summarizer");

    expect([...runs.keys()]).toEqual([
      "canvas-run",
      "other-draft",
      "other-project",
    ]);
  });
});
