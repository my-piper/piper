import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  storeTestCases,
  storeTestRuns,
  StoredTestRun,
} from "../../helpers/test-run-store";

const doubles = vi.hoisted(() => ({
  testCases: { countDocuments: vi.fn() },
  testRuns: {
    insertOne: vi.fn(),
    findOne: vi.fn(),
    find: vi.fn(),
    updateOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    deleteOne: vi.fn(),
    deleteMany: vi.fn(),
  },
}));

vi.mock("app/mongo", () => ({ default: doubles }));

const { draftTests, hasTestCases } = await import("packages/tests/gate");

const PROJECT = "project-http";
const DRAFT = {
  _id: "owner-user/summarizer",
  draftedAt: new Date("2026-01-01T00:00:00.000Z"),
};
const STARTED = new Date("2026-01-02T00:00:00.000Z");
const BEFORE_RUN = new Date("2026-01-01T12:00:00.000Z");
// ids sort by age, as the ulids of runs do
const EARLIER = "01J00000000000000000000001";
const LATER = "01J00000000000000000000002";

function testCase(changes: object = {}) {
  return { project: PROJECT, updatedAt: BEFORE_RUN, ...changes };
}

function results(...statuses: string[]) {
  return statuses.map((status, index) => ({
    case: `case-${index + 1}`,
    name: `Case ${index + 1}`,
    status,
  }));
}

function run(changes: object = {}): StoredTestRun {
  return {
    _id: EARLIER,
    project: PROJECT,
    target: `draft:${DRAFT._id}`,
    full: true,
    status: "passed",
    startedAt: STARTED,
    draft: {
      prefix: "owner-user",
      slug: "summarizer",
      draftedAt: DRAFT.draftedAt,
    },
    results: results("passed", "passed"),
    ...changes,
  };
}

function stored(...runs: object[]) {
  storeTestRuns(doubles.testRuns, ...runs);
}

beforeEach(() => {
  vi.resetAllMocks();
  storeTestCases(doubles.testCases.countDocuments, testCase(), testCase());
  stored();
});

describe("hasTestCases", () => {
  it.each([
    { name: "a Project with cases", cases: [testCase()], expected: true },
    { name: "a Project without cases", cases: [], expected: false },
    {
      name: "cases of another Project only",
      cases: [testCase({ project: "project-2" })],
      expected: false,
    },
  ])("answers $expected for $name", async ({ cases, expected }) => {
    storeTestCases(doubles.testCases.countDocuments, ...cases);

    const found = await hasTestCases(PROJECT);

    expect(found).toBe(expected);
  });
});

describe("the test state of a Draft", () => {
  it("is none for a Project without Test Cases, whatever its runs say", async () => {
    storeTestCases(doubles.testCases.countDocuments);
    stored(run({ status: "failed", results: results("failed") }));

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests).toBeNull();
  });

  it("is passed, with the run and its counts, after a full passed run", async () => {
    stored(run());

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests).toEqual({
      status: "passed",
      run: EARLIER,
      ranAt: STARTED,
      passed: 2,
      total: 2,
    });
  });

  it.each([
    { name: "there is no run", runs: [] },
    { name: "there is only a partial run", runs: [run({ full: false })] },
    {
      name: "there is only a stopped run",
      runs: [run({ status: "stopped", results: results("stopped") })],
    },
    {
      name: "there is only a run on the saved Project",
      runs: [run({ target: "canvas" })],
    },
    {
      name: "there is only a run on another Draft",
      runs: [run({ target: "draft:member-user/summarizer" })],
    },
    {
      name: "there is only a run of another Project",
      runs: [run({ project: "project-2" })],
    },
  ])("is not-run when $name", async ({ runs }) => {
    stored(...runs);

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests).toEqual({
      status: "not-run",
      reason: "The tests were not run on this draft",
    });
  });

  it.each([
    {
      name: "a later partial run that failed",
      later: { full: false, status: "failed", results: results("failed") },
    },
    {
      name: "a later stopped run",
      later: { status: "stopped", results: results("passed", "stopped") },
    },
  ])("keeps an earlier full passed run despite $name", async ({ later }) => {
    stored(run(), run({ _id: LATER, ...later }));

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests).toMatchObject({ status: "passed", run: EARLIER });
  });

  it("reads the latest full run", async () => {
    stored(
      run(),
      run({ _id: LATER, status: "failed", results: results("failed") })
    );

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests).toMatchObject({ status: "failed", run: LATER });
  });

  it.each(["passed", "running"])(
    "is stale when the Draft was saved again after a %s run",
    async (status) => {
      stored(run({ status }));

      const tests = await draftTests(PROJECT, {
        ...DRAFT,
        draftedAt: new Date("2026-01-03T00:00:00.000Z"),
      });

      expect(tests).toMatchObject({
        status: "stale",
        reason: "The draft was saved again after its last test run",
        run: EARLIER,
      });
    }
  );

  it("is running while the latest full run is", async () => {
    stored(
      run(),
      run({
        _id: LATER,
        status: "running",
        results: results("passed", "running"),
      })
    );

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests).toEqual({
      status: "running",
      reason: "The tests are running",
      run: LATER,
      ranAt: STARTED,
      passed: 1,
      total: 2,
    });
  });

  it.each([
    { when: "as the run started", after: 0, status: "passed" },
    { when: "after the run started", after: 1, status: "stale" },
  ])("is $status when a case was saved $when", async ({ after, status }) => {
    storeTestCases(
      doubles.testCases.countDocuments,
      testCase(),
      testCase({ updatedAt: new Date(STARTED.getTime() + after) })
    );
    stored(run());

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests?.status).toBe(status);
  });

  it("says why a case saved since the run makes it stale", async () => {
    storeTestCases(
      doubles.testCases.countDocuments,
      testCase({ updatedAt: new Date("2026-01-03T00:00:00.000Z") })
    );
    stored(run({ status: "failed", results: results("failed") }));

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests).toMatchObject({
      status: "stale",
      reason: "A test case was added or edited after the last test run",
    });
    expect(tests?.failed).toBeUndefined();
  });

  it("stays passed when a case of the run was deleted since", async () => {
    storeTestCases(doubles.testCases.countDocuments, testCase());
    stored(run());

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests).toMatchObject({ status: "passed", passed: 2, total: 2 });
  });

  it.each([
    {
      statuses: ["passed", "failed"],
      reason: "1 test case failed",
      passed: 1,
      failed: ["Case 2"],
    },
    {
      statuses: ["failed", "passed", "failed"],
      reason: "2 test cases failed",
      passed: 1,
      failed: ["Case 1", "Case 3"],
    },
  ])(
    "is failed and names the cases: $reason",
    async ({ statuses, reason, passed, failed }) => {
      stored(run({ status: "failed", results: results(...statuses) }));

      const tests = await draftTests(PROJECT, DRAFT);

      expect(tests).toEqual({
        status: "failed",
        reason,
        failed,
        run: EARLIER,
        ranAt: STARTED,
        passed,
        total: statuses.length,
      });
    }
  );

  it("names at most 10 failed cases and counts them all", async () => {
    stored(
      run({
        status: "failed",
        results: results(...Array<string>(12).fill("failed")),
      })
    );

    const tests = await draftTests(PROJECT, DRAFT);

    expect(tests).toMatchObject({
      reason: "12 test cases failed",
      passed: 0,
      total: 12,
    });
    expect(tests?.failed).toEqual(
      Array.from({ length: 10 }, (_, index) => `Case ${index + 1}`)
    );
  });
});
