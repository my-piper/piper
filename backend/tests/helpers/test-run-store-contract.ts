import { TestResult, TestRun } from "models/test-run";
import type { TestRunStore } from "packages/tests/run-store";
import { toInstance } from "utils/transform";
import { beforeEach, describe, expect, it, vi } from "vitest";

const PROJECT = "project-a";
const CANVAS = { project: PROJECT, target: "canvas" };
const DRAFT = { project: PROJECT, target: "draft:owner-user/summarizer" };
const STARTED = new Date("2026-01-02T03:00:00.000Z");
const NOW = new Date("2026-01-02T03:04:05.000Z");

function result(letter: string, changes: object = {}) {
  return {
    case: `case-${letter}`,
    name: `Case ${letter}`,
    inputs: { enabled: true },
    checks: [{ output: "result", kind: "produced" }],
    launch: `launch-${letter}`,
    status: "running",
    ...changes,
  };
}

function run(_id: string, changes: object = {}) {
  return toInstance(
    {
      _id,
      ...CANVAS,
      full: true,
      status: "running",
      startedAt: STARTED,
      startedBy: { _id: "owner-user" },
      outputTypes: { result: "json" },
      results: [result("a")],
      ...changes,
    },
    TestRun
  );
}

const ended = (_id: string, changes: object = {}) =>
  run(_id, {
    status: "passed",
    results: [result("a", { status: "passed" })],
    ...changes,
  });

/**
 * The rules every adapter of the Test Run store keeps. The unit suite runs
 * them on `MemoryTestRunStore`, the integration suite on real MongoDB, so what
 * the other unit tests see is what production does.
 */
export function testRunStoreContract(
  store: TestRunStore,
  clear: () => Promise<unknown>
) {
  async function seed(...runs: TestRun[]) {
    for (const each of runs) {
      expect(await store.add(each)).toBe(true);
    }
  }

  /** The stored ids of these Projects, oldest first. */
  async function ids(...projects: string[]) {
    const pages = await Promise.all(
      (projects.length ? projects : [PROJECT]).map((project) =>
        store.list({ project, limit: 100 })
      )
    );
    return pages
      .flat()
      .map(({ _id }) => _id)
      .sort();
  }

  const statuses = ({ results }: TestRun) =>
    results.map(({ status }) => status);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    await clear();
    return () => vi.useRealTimers();
  });

  describe("adding a run", () => {
    it("keeps one run in progress per target", async () => {
      await seed(run("run-1"));

      const second = await store.add(run("run-2"));

      expect(second).toBe(false);
      expect(await ids()).toEqual(["run-1"]);
    });

    it.each([
      { kind: "another target", changes: DRAFT },
      { kind: "another Project", changes: { project: "other" } },
      { kind: "a run that ended at once", changes: { status: "failed" } },
    ])("adds $kind beside it", async ({ changes }) => {
      await seed(run("run-1"));

      const added = await store.add(run("run-2", changes));

      expect(added).toBe(true);
    });

    it("lets only one of two runs started at once in", async () => {
      const added = await Promise.all([
        store.add(run("run-1")),
        store.add(run("run-2")),
      ]);

      expect(added.sort()).toEqual([false, true]);
      expect(await ids()).toHaveLength(1);
    });

    it("lets the next one in once the last ended", async () => {
      await seed(run("run-1"));
      await store.settle("run-1", "launch-a", { status: "passed" });

      const added = await store.add(run("run-2"));

      expect(added).toBe(true);
    });

    it("tells which targets and runs are in progress", async () => {
      await seed(run("run-1"), ended("run-2", DRAFT));

      const seen = {
        canvas: await store.hasRunning(CANVAS),
        draft: await store.hasRunning(DRAFT),
        first: await store.isRunning("run-1"),
        second: await store.isRunning("run-2"),
        gone: await store.isRunning("gone"),
      };

      expect(seen).toEqual({
        canvas: true,
        draft: false,
        first: true,
        second: false,
        gone: false,
      });
    });
  });

  describe("reading runs", () => {
    it("gives a run with its results in full, without the output types", async () => {
      await seed(run("run-1"));

      const stored = await store.get("run-1", PROJECT);

      expect(stored).toBeInstanceOf(TestRun);
      expect(stored.outputTypes).toBeUndefined();
      expect(stored).toMatchObject({
        ...CANVAS,
        startedAt: STARTED,
        startedBy: { _id: "owner-user" },
      });
      expect(stored.results[0]).toMatchObject({
        case: "case-a",
        inputs: new Map([["enabled", true]]),
        checks: [{ output: "result", kind: "produced" }],
      });
    });

    it("finds no run that is gone or another Project's", async () => {
      await seed(run("run-1"));

      const gone = await store.get("run-2");
      const other = await store.get("run-1", "other");

      expect([gone, other]).toEqual([null, null]);
    });

    it.each([
      { query: {}, expected: ["run-4", "run-3", "run-2"] },
      { query: { limit: 2 }, expected: ["run-4", "run-3"] },
      { query: { cursor: "run-3" }, expected: ["run-2"] },
      { query: { target: DRAFT.target }, expected: ["run-3"] },
    ])("lists $expected for $query", async ({ query, expected }) => {
      await seed(
        ended("run-1", { project: "other" }),
        ended("run-2"),
        ended("run-3", DRAFT),
        ended("run-4")
      );

      const page = await store.list({ project: PROJECT, limit: 10, ...query });

      expect(page.map(({ _id }) => _id)).toEqual(expected);
    });

    it("lists results without their heavy fields", async () => {
      const heavy = {
        status: "failed",
        finishedAt: NOW,
        checkResults: [{ output: "result", kind: "produced", passed: false }],
        error: "Failed",
        problems: ["Problem"],
      };
      await seed(ended("run-1", { results: [result("a", heavy)] }));

      const [listed] = await store.list({ project: PROJECT, limit: 1 });

      expect(listed.outputTypes).toBeUndefined();
      expect(listed.results).toEqual([
        new TestResult({
          case: "case-a",
          name: "Case a",
          launch: "launch-a",
          status: "failed",
          finishedAt: NOW,
        }),
      ]);
    });

    it("finds the run of a Launch with what judging it needs", async () => {
      await seed(run("run-1"), ended("run-2", { results: [result("b")] }));

      const found = await store.ofLaunch("launch-b");
      const none = await store.ofLaunch("launch-x");

      expect(none).toBeNull();
      expect(found).toMatchObject({
        _id: "run-2",
        outputTypes: new Map([["result", "json"]]),
        results: [{ checks: [{ output: "result", kind: "produced" }] }],
      });
    });

    it("lists the runs in progress of every Project", async () => {
      await seed(
        run("run-1"),
        ended("run-2"),
        run("run-3", { project: "other" })
      );

      const running = await store.listRunning();

      expect(running.map(({ _id }) => _id).sort()).toEqual(["run-1", "run-3"]);
      expect(running[0]).toMatchObject({
        startedAt: STARTED,
        results: [{ launch: "launch-a", status: "running" }],
      });
    });
  });

  describe("the verdict the publish gate reads", () => {
    it("is the newest full run of the target that wasn't stopped", async () => {
      await seed(
        ended("run-1", DRAFT),
        ended("run-2", { ...DRAFT, status: "failed" }),
        ended("run-3", { ...DRAFT, status: "stopped" }),
        ended("run-4", { ...DRAFT, full: false }),
        ended("run-5"),
        ended("run-6", { ...DRAFT, project: "other" })
      );

      const verdict = await store.verdict(DRAFT);

      expect(verdict).toMatchObject({ _id: "run-2", status: "failed" });
    });

    it("is a later run in progress, and none without a full run", async () => {
      await seed(
        ended("run-1"),
        run("run-2"),
        ended("run-3", {
          ...DRAFT,
          full: false,
        })
      );

      const canvas = await store.verdict(CANVAS);
      const draft = await store.verdict(DRAFT);

      expect(canvas?._id).toBe("run-2");
      expect(draft).toBeNull();
    });
  });

  describe("settling a case", () => {
    it("gives it the verdict and leaves the run open for the others", async () => {
      await seed(run("run-1", { results: [result("a"), result("b")] }));

      const settled = await store.settle("run-1", "launch-b", {
        status: "failed",
        error: "It broke",
      });

      const stored = await store.get("run-1");
      expect(settled).toBe(true);
      expect(stored.status).toBe("running");
      expect(stored.finishedAt).toBeUndefined();
      expect(statuses(stored)).toEqual(["running", "failed"]);
      expect(stored.results[1]).toMatchObject({
        case: "case-b",
        name: "Case b",
        launch: "launch-b",
        error: "It broke",
        finishedAt: NOW,
      });
    });

    it.each([
      { first: "passed", last: "passed", outcome: "passed" },
      { first: "failed", last: "passed", outcome: "failed" },
      { first: "passed", last: "failed", outcome: "failed" },
    ] as const)(
      "ends the run as $outcome after $first and $last",
      async ({ first, last, outcome }) => {
        await seed(run("run-1", { results: [result("a"), result("b")] }));

        await store.settle("run-1", "launch-a", { status: first });
        await store.settle("run-1", "launch-b", { status: last });

        expect(await store.get("run-1")).toMatchObject({
          status: outcome,
          finishedAt: NOW,
        });
      }
    );

    it("ends the run when its cases settle at once", async () => {
      const letters = ["a", "b", "c", "d"];
      await seed(
        run("run-1", { results: letters.map((letter) => result(letter)) })
      );

      await Promise.all(
        letters.map((letter) =>
          store.settle("run-1", `launch-${letter}`, { status: "passed" })
        )
      );

      expect((await store.get("run-1")).status).toBe("passed");
    });

    it("keeps the first verdict", async () => {
      await seed(run("run-1", { results: [result("a"), result("b")] }));
      await store.settle("run-1", "launch-a", { status: "passed" });

      const again = await store.settle("run-1", "launch-a", {
        status: "failed",
      });

      expect(again).toBe(false);
      expect(statuses(await store.get("run-1"))).toEqual(["passed", "running"]);
    });
  });

  describe("failing a case whose Launch did not start", () => {
    it("takes the Launch off it as it fails, and ends the run with its last one", async () => {
      await seed(run("run-1", { results: [result("a")] }));

      const failed = await store.failStart("run-1", "launch-a", "No inputs");

      const stored = await store.get("run-1");
      expect(failed).toBe(true);
      expect(stored).toMatchObject({ status: "failed", finishedAt: NOW });
      expect(stored.results[0]).toMatchObject({
        status: "failed",
        error: "No inputs",
        finishedAt: NOW,
      });
      expect(stored.results[0].launch).toBeUndefined();
    });

    it("keeps a verdict already given", async () => {
      await seed(run("run-1", { results: [result("a"), result("b")] }));
      await store.settle("run-1", "launch-a", { status: "passed" });

      const failed = await store.failStart("run-1", "launch-a", "No inputs");

      const stored = await store.get("run-1");
      expect(failed).toBe(false);
      expect(stored.results[0]).toMatchObject({
        status: "passed",
        launch: "launch-a",
      });
    });
  });

  describe("closing a run", () => {
    it("ends one left in progress with no open case", async () => {
      await seed(
        run("run-1", { results: [result("a", { status: "passed" })] })
      );

      await store.close("run-1");

      expect(await store.get("run-1")).toMatchObject({
        status: "passed",
        finishedAt: NOW,
      });
    });

    it("leaves one with an open case, and one that ended", async () => {
      await seed(run("run-1"), ended("run-2", { status: "stopped" }));

      await store.close("run-1");
      await store.close("run-2");

      const [second, first] = await store.list({ project: PROJECT, limit: 2 });
      expect([first.status, second.status]).toEqual(["running", "stopped"]);
    });
  });

  describe("stopping a run", () => {
    it("stops the open cases only and returns them as they were", async () => {
      await seed(
        run("run-1", {
          results: [
            result("a", { status: "passed" }),
            result("b"),
            result("c"),
          ],
        })
      );

      const open = await store.stop("run-1", PROJECT);

      const stored = await store.get("run-1");
      expect(open.map(({ launch, status }) => [launch, status])).toEqual([
        ["launch-b", "running"],
        ["launch-c", "running"],
      ]);
      expect(stored).toMatchObject({ status: "stopped", finishedAt: NOW });
      expect(statuses(stored)).toEqual(["passed", "stopped", "stopped"]);
      expect(stored.results[0].finishedAt).toBeUndefined();
      expect(stored.results[1].finishedAt).toEqual(NOW);
    });

    it("keeps a case stopped whose verdict comes later", async () => {
      await seed(run("run-1"));
      await store.stop("run-1", PROJECT);

      const settled = await store.settle("run-1", "launch-a", {
        status: "passed",
      });

      const stored = await store.get("run-1");
      expect(settled).toBe(false);
      expect([stored.status, ...statuses(stored)]).toEqual([
        "stopped",
        "stopped",
      ]);
    });

    it.each([
      { kind: "an ended run", _id: "run-2", project: PROJECT },
      { kind: "another Project's run", _id: "run-1", project: "other" },
      { kind: "a run that is gone", _id: "run-3", project: PROJECT },
    ])("changes nothing for $kind", async ({ _id, project }) => {
      await seed(run("run-1"), ended("run-2"));

      const open = await store.stop(_id, project);

      const [second, first] = await store.list({ project: PROJECT, limit: 2 });
      expect(open).toBeNull();
      expect([first.status, second.status]).toEqual(["running", "passed"]);
    });
  });

  it("forgets the Launches of the named cases only", async () => {
    await seed(
      run("run-1", { results: [result("a"), result("b"), result("c")] })
    );

    await store.forgetLaunches("run-1", ["case-a", "case-c"]);
    await store.forgetLaunches("run-1", []);

    const { results } = await store.get("run-1");
    expect(results.map(({ launch }) => launch)).toEqual([
      undefined,
      "launch-b",
      undefined,
    ]);
  });

  describe("pruning", () => {
    const three = (prefix: string, changes: object) =>
      [1, 2, 3].map((n) => ended(`${prefix}-${n}`, changes));

    const everyTarget = () => [
      ...three("canvas", {}),
      ...three("draft", DRAFT),
      ...three("other", { project: "other" }),
    ];

    it("drops the older runs of one target only", async () => {
      await seed(...everyTarget());

      await store.prune(DRAFT, 1);

      expect(await ids(PROJECT, "other")).toEqual([
        "canvas-1",
        "canvas-2",
        "canvas-3",
        "draft-3",
        "other-1",
        "other-2",
        "other-3",
      ]);
    });

    it.each([
      { keep: 1, dropped: 6 },
      { keep: 2, dropped: 3 },
      { keep: 3, dropped: 0 },
    ])(
      "drops the $dropped runs it counted beyond $keep of each target",
      async ({ keep, dropped }) => {
        await seed(...everyTarget());

        const counted = await store.countBeyond(keep);
        const pruned = await store.pruneAll(keep);

        expect({ counted, pruned }).toEqual({
          counted: dropped,
          pruned: dropped,
        });
        expect(await ids(PROJECT, "other")).toHaveLength(9 - dropped);
      }
    );

    it("keeps a run in progress and the verdict of the gate", async () => {
      await seed(
        run("run-1", { full: false }),
        ended("run-2", { status: "failed" }),
        ended("run-3", { status: "stopped" }),
        ended("run-4", { full: false }),
        ended("run-5", { full: false })
      );

      const pruned = await store.pruneAll(1);

      expect(pruned).toBe(2);
      expect(await ids()).toEqual(["run-1", "run-2", "run-5"]);
    });
  });

  describe("removing runs", () => {
    beforeEach(() =>
      seed(
        ended("run-1"),
        run("run-2"),
        ended("run-3", DRAFT),
        run("run-4", DRAFT),
        run("run-5", { ...DRAFT, project: "other" })
      )
    );

    it.each([
      {
        kind: "one run",
        remove: () => store.remove("run-2"),
        left: ["run-1", "run-3", "run-4", "run-5"],
      },
      {
        kind: "a target, its run in progress too",
        remove: () => store.removeTarget(DRAFT),
        left: ["run-1", "run-2", "run-5"],
      },
      {
        kind: "a Project",
        remove: () => store.removeProject(PROJECT),
        left: ["run-5"],
      },
    ])("removes $kind and no other", async ({ remove, left }) => {
      await remove();

      expect(await ids(PROJECT, "other")).toEqual(left);
    });
  });
}
