import { randomUUID } from "node:crypto";
import type {
  ArchivedNode,
  ArchivedRun,
  LaunchesPage,
  LaunchHistory,
} from "packages/launches/history/store";
import { beforeEach, describe, expect, it } from "vitest";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-03-10T12:00:00.000Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

// user data MongoDB would read as paths and expressions (#815)
const AWKWARD = { "a.b": "$c", $d: { "e.f": 1 } };

/**
 * What every store of the Launch history does, run on the in-memory one and on
 * Mongo. Other Launches may be there: each test reads only its own.
 */
export function describeLaunchHistory(name: string, history: LaunchHistory) {
  let run: string;

  const id = (launch: string) => `${run}-${launch}`;
  const mine = (ids: string[]) =>
    ids
      .filter((_id) => _id.startsWith(run))
      .map((_id) => _id.slice(run.length + 1));

  async function add(launch: string, fields: object = {}) {
    const stored = { _id: id(launch), launchedAt: NOW, ...fields };
    await history.add(stored);
    return id(launch);
  }

  function node(launch: string, changes: Partial<ArchivedNode> = {}) {
    const key = changes.node ?? "a";
    return {
      _id: `${id(launch)}:${key}`,
      launch: id(launch),
      node: key,
      archivedAt: NOW,
      status: { state: "done" },
      state: null,
      progress: null,
      inputs: AWKWARD,
      outputs: null,
      children: null,
      logs: { lines: [], dropped: 0 },
      ...changes,
    };
  }

  function archivedRun(changes: Partial<ArchivedRun> = {}): ArchivedRun {
    return {
      pipeline: { name: run, inputs: {}, outputs: AWKWARD },
      errors: [],
      failures: [],
      status: null,
      interruptCause: null,
      nodes: [],
      ...changes,
    };
  }

  async function collect<T extends string | { _id: string }>(
    launches: AsyncIterable<T>
  ) {
    const ids: string[] = [];
    for await (const launch of launches) {
      ids.push(typeof launch === "string" ? launch : launch._id);
    }
    return mine(ids);
  }

  async function listed(page: Partial<LaunchesPage>) {
    const launches = await history.list({
      visibleTo: "all",
      project: id("project"),
      parent: "any",
      limit: 10,
      ...page,
    });
    return mine(launches.map(({ _id }) => _id));
  }

  beforeEach(() => {
    run = `history-${randomUUID()}`;
  });

  describe(`${name}: a Launch`, () => {
    it("is read whole, or with the fields asked for", async () => {
      const _id = await add("a", { comment: "hi", outputs: AWKWARD });

      expect(await history.read(_id)).toEqual({
        _id,
        launchedAt: NOW,
        comment: "hi",
        outputs: AWKWARD,
      });
      expect(await history.read(_id, ["comment", "missing"])).toEqual({
        _id,
        comment: "hi",
      });
      expect(await history.read(id("missing"))).toBeNull();
    });

    it("is stored once", async () => {
      await add("a");

      await expect(add("a")).rejects.toThrow();
    });

    it("keeps the first status it ended with", async () => {
      const _id = await add("a");

      await history.setStatus(_id, "interrupted", "user");
      await history.setStatus(_id, "done", null);

      expect(await history.read(_id, ["status", "interruptCause"])).toEqual({
        _id,
        status: "interrupted",
        interruptCause: "user",
      });
    });

    it("takes its start, inputs and errors", async () => {
      const _id = await add("a");

      await history.setStarted(_id, NOW);
      await history.setInputs(_id, { text: { data: { value: "$x" } } });
      await history.setErrors(_id, ["boom"], [{ node: "a", message: "boom" }]);

      expect(await history.read(_id)).toEqual({
        _id,
        launchedAt: NOW,
        startedAt: NOW,
        inputs: { text: { data: { value: "$x" } } },
        errors: ["boom"],
        failures: [{ node: "a", message: "boom" }],
      });
    });

    it("names its Child Launches", async () => {
      await add("parent");
      await add("child", { parent: id("parent") });

      expect(mine(await history.childrenOf(id("parent")))).toEqual(["child"]);
      expect(await history.childrenOf(id("child"))).toEqual([]);
    });
  });

  describe(`${name}: an output`, () => {
    it("is added beside the others, as data", async () => {
      const _id = await add("a");

      await history.setOutput(_id, "one", { data: AWKWARD }, {});
      await history.setOutput(_id, "two", { data: 2 }, {});

      expect(await history.read(_id, ["outputs", "archived"])).toEqual({
        _id,
        outputs: { one: { data: AWKWARD }, two: { data: 2 } },
      });
    });

    it("reaches an archive that is there already", async () => {
      const _id = await add("a");
      await history.completeArchive(_id, { one: "{}" }, { one: { value: 1 } });

      await history.setOutput(_id, "two", { data: 2 }, AWKWARD);
      await history.addArchivedData(_id, { three: AWKWARD });

      expect(await history.read(_id, ["archived"])).toEqual({
        _id,
        archived: {
          at: expect.any(Date),
          outputs: { one: "{}" },
          outputData: { one: { value: 1 }, two: AWKWARD, three: AWKWARD },
        },
      });
    });
  });

  describe(`${name}: the archive`, () => {
    it("keeps the run's errors, Nodes and pipeline, and is not complete yet", async () => {
      const _id = await add("a");
      const archived = archivedRun({
        errors: ["boom"],
        failures: [{ message: "boom", cause: "$cause" }],
        status: "interrupted",
        interruptCause: "user",
        nodes: [node("a"), node("a", { node: "b" })],
      });

      const found = await history.archive(_id, archived);

      const stored = await history.read<{ pipelineHash: string }>(_id);
      expect(found).toBe(true);
      expect(stored).toEqual({
        _id,
        launchedAt: NOW,
        pipelineHash: expect.any(String),
        errors: ["boom"],
        failures: [{ message: "boom", cause: "$cause" }],
        status: "interrupted",
        interruptCause: "user",
      });
      expect(await history.readPipeline(stored.pipelineHash)).toEqual(
        archived.pipeline
      );
      expect(
        await history.readPipeline(stored.pipelineHash, ["outputs"])
      ).toEqual({ outputs: AWKWARD });
      expect(await history.readNode(_id, "a")).toEqual(node("a"));
      expect(await history.readNode(_id, "missing")).toBeNull();
      expect(
        (await history.readNodes(_id)).map((stored) => stored.node).sort()
      ).toEqual(["a", "b"]);
    });

    it("leaves a stored status, and replaces the Nodes of an earlier archive", async () => {
      const _id = await add("a", { status: "done" });
      await history.archive(
        _id,
        archivedRun({ nodes: [node("a", { state: { old: true } })] })
      );

      await history.archive(
        _id,
        archivedRun({ status: "error", nodes: [node("a")] })
      );

      expect(await history.read(_id, ["status"])).toEqual({
        _id,
        status: "done",
      });
      expect(await history.readNodes(_id)).toEqual([node("a")]);
    });

    it("stores no Node of a Launch that is gone", async () => {
      const found = await history.archive(
        id("gone"),
        archivedRun({ nodes: [node("gone")] })
      );

      expect(found).toBe(false);
      expect(await history.readNodes(id("gone"))).toEqual([]);
    });

    it("has no pipeline for an unknown hash", async () => {
      expect(await history.readPipeline(id("hash"))).toBeNull();
    });
  });

  describe(`${name}: a page`, () => {
    beforeEach(async () => {
      const project = { _id: id("project"), createdBy: { _id: "creator" } };
      await add("1", {
        project,
        launchedAt: ago(1),
        cursor: "5",
        launchedBy: { _id: "launcher" },
        status: "error",
        failures: [
          { node: "a", signature: "boom" },
          { node: "b", signature: "bad", kind: "user" },
        ],
        environment: { secret: "x" },
      });
      await add("2", {
        project,
        launchedAt: ago(2),
        cursor: "4",
        parent: id("1"),
        parentNode: "call",
      });
      await add("3", {
        project,
        launchedAt: ago(3),
        cursor: "3",
        status: "done",
        deploy: { prefix: null, slug: "deployed" },
      });
      await add("other", {
        project: { _id: id("other-project") },
        launchedAt: ago(1),
        cursor: "6",
      });
    });

    it.each<[string, Partial<LaunchesPage>, string[]]>([
      ["every Launch, newest first", {}, ["1", "2", "3"]],
      ["no more than the limit", { limit: 2 }, ["1", "2"]],
      ["those before a cursor", { cursor: "4" }, ["3"]],
      ["top-level ones by default", { parent: undefined }, ["1", "3"]],
      ["top-level ones", { parent: "null" }, ["1", "3"]],
      ["Child Launches", { parent: "child" }, ["2"]],
      ["those of a parent's Node", { parentNode: "call" }, ["2"]],
      ["those a user launched", { launchedBy: "launcher" }, ["1"]],
      [
        "those of an unprefixed Deploy",
        { deploy: { prefix: null, slug: "deployed" } },
        ["3"],
      ],
      [
        "none of a Deploy with a prefix",
        { deploy: { prefix: "p", slug: "deployed" } },
        [],
      ],
      ["those since a time", { since: ago(2) }, ["1", "2"]],
      ["those with a status", { status: "done" }, ["3"]],
      ["those that stored none", { status: "unended" }, ["2"]],
      [
        "those with one failure that matches",
        { failure: { node: "a", signature: "boom", kind: "app" } },
        ["1"],
      ],
      [
        "none when two failures match together",
        { failure: { node: "a", signature: "bad" } },
        [],
      ],
      [
        "those a user launched or may see, as launcher",
        { visibleTo: { user: "launcher", projects: [] } },
        ["1"],
      ],
      [
        "those of a user's own Project",
        { visibleTo: { user: "creator", projects: [] } },
        ["1", "2", "3"],
      ],
      [
        "none to a stranger",
        { visibleTo: { user: "stranger", projects: ["another"] } },
        [],
      ],
    ])("answers %s", async (_, page, launches) => {
      expect(await listed(page)).toEqual(launches);
    });

    it("answers those of a Project the user may open", async () => {
      const visibleTo = { user: "stranger", projects: [id("project")] };

      expect(await listed({ visibleTo })).toEqual(["1", "2", "3"]);
    });

    it("leaves out what a list does not show", async () => {
      const [launch] = await history.list({
        visibleTo: "all",
        project: id("project"),
        limit: 1,
      });

      expect(launch).toMatchObject({ _id: id("1"), status: "error" });
      expect(launch).not.toHaveProperty("environment");
    });

    it("reads several Launches by id, those the user sees", async () => {
      const ids = ["1", "3", "other", "missing"].map(id);
      const visibleTo = { user: "creator", projects: [] };

      const all = await history.readMany(ids, ["status"]);
      const seen = await history.readMany(ids, ["status"], visibleTo);

      expect(mine(all.map(({ _id }) => _id)).sort()).toEqual([
        "1",
        "3",
        "other",
      ]);
      expect(seen).toHaveLength(2);
      expect(seen).toContainEqual({ _id: id("3"), status: "done" });
      expect(await history.readMany([], ["status"])).toEqual([]);
    });
  });

  describe(`${name}: error groups`, () => {
    beforeEach(async () => {
      const failed = {
        project: { _id: id("project") },
        status: "error",
      };
      const boom = { node: "a", signature: "boom", nodeTitle: "A" };
      await add("new", {
        ...failed,
        launchedAt: ago(1),
        failures: [
          { ...boom, message: "boom 2", cause: "c" },
          { ...boom, message: "boom 3" },
          { node: "b", message: "bad", kind: "user" },
        ],
      });
      await add("old", {
        ...failed,
        launchedAt: ago(2),
        calledVia: "mcp",
        parent: null,
        failures: [{ ...boom, message: "boom 1", kind: "app" }],
      });
      await add("child", {
        ...failed,
        launchedAt: ago(3),
        parent: id("new"),
        errors: ["lost"],
      });
      await add("too-old", { ...failed, launchedAt: ago(9), errors: ["lost"] });
      await add("fine", { ...failed, status: "done", launchedAt: ago(1) });
    });

    it("counts a Launch once per group, with its latest error", async () => {
      const { failed, groups } = await history.errorGroups({
        project: id("project"),
        since: ago(7),
        origin: "all",
        limit: 10,
      });

      expect(failed).toBe(3);
      expect(groups).toHaveLength(3);
      const [first] = groups;
      expect({ ...first, origins: [...first.origins].sort() }).toMatchObject({
        node: "a",
        signature: "boom",
        kind: "app",
        launches: 2,
        firstSeen: ago(2),
        lastSeen: ago(1),
        latest: { message: "boom 2", cause: "c", nodeTitle: "A" },
        origins: ["mcp", "ui"],
      });
      expect(groups.slice(1)).toMatchObject([
        { node: "b", signature: "bad", kind: "user", launches: 1 },
        { node: "", signature: "lost", kind: "app", origins: ["child"] },
      ]);
    });

    it.each([
      { origin: "direct" as const, failed: 2, groups: ["boom", "bad"] },
      { origin: "called" as const, failed: 1, groups: ["lost"] },
    ])("reads only $origin Launches", async ({ origin, failed, groups }) => {
      const found = await history.errorGroups({
        project: id("project"),
        since: ago(7),
        origin,
        limit: 10,
      });

      expect(found.failed).toBe(failed);
      expect(found.groups.map(({ signature }) => signature)).toEqual(groups);
    });

    it("answers no more groups than the limit", async () => {
      const { failed, groups } = await history.errorGroups({
        project: id("project"),
        since: ago(7),
        origin: "all",
        limit: 1,
      });

      expect(failed).toBe(3);
      expect(groups).toHaveLength(1);
    });
  });

  describe(`${name}: the retention`, () => {
    it("walks old, unarchived and unended Launches", async () => {
      const before = await history.countEndedBefore(ago(7));
      await add("old-ended", { launchedAt: ago(8), status: "done" });
      await add("old-unended", { launchedAt: ago(8) });
      await add("ended", { launchedAt: ago(2), status: "error" });
      await add("newer-ended", { launchedAt: ago(1), status: "done" });
      await add("archived", { launchedAt: ago(1), status: "done" });
      await history.completeArchive(id("archived"), {}, {});
      await add("unended", { launchedAt: ago(2), startedAt: NOW });

      const counted = (await history.countEndedBefore(ago(7))) - before;

      expect(counted).toBe(1);
      expect(await collect(history.launchedBefore(ago(7), "ended"))).toEqual([
        "old-ended",
      ]);
      expect(await collect(history.launchedBefore(ago(7), "unended"))).toEqual([
        "old-unended",
      ]);
      expect(await collect(history.unarchived(ago(7)))).toEqual([
        "newer-ended",
        "ended",
      ]);
      expect(await collect(history.unended(ago(7), ago(1)))).toEqual([
        "unended",
      ]);
    });

    it("removes Launches with their Nodes", async () => {
      await add("a");
      await add("b");
      await history.archive(id("a"), archivedRun({ nodes: [node("a")] }));
      await history.archive(id("b"), archivedRun({ nodes: [node("b")] }));

      const removed = await history.remove([id("a"), id("missing")]);

      expect(removed).toBe(1);
      expect(await history.remove([])).toBe(0);
      expect(await history.read(id("a"))).toBeNull();
      expect(await history.readNodes(id("a"))).toEqual([]);
      expect(await history.readNodes(id("b"))).toHaveLength(1);
    });

    it("keeps the Nodes of a Launch that is there", async () => {
      await add("a");
      await history.archive(id("a"), archivedRun({ nodes: [node("a")] }));

      await history.removeOrphanNodes(ago(1));

      expect(await history.readNodes(id("a"))).toHaveLength(1);
    });
  });

  describe(`${name}: changing records`, () => {
    it("signs failures by their place", async () => {
      const failures = [{ message: "one" }, { message: "two" }];
      await add("failed", { failures });
      await add("fine", { failures: [] });

      const found = await collect(history.withFailures());
      await history.signFailures([
        { _id: id("failed"), signatures: new Map([[1, "two-signed"]]) },
      ]);

      expect(found).toEqual(["failed"]);
      expect(await history.read(id("failed"), ["failures"])).toEqual({
        _id: id("failed"),
        failures: [
          { message: "one" },
          { message: "two", signature: "two-signed" },
        ],
      });
    });

    it("rewrites a Launch: outputs by key, the rest whole", async () => {
      const _id = await add("a", {
        inputs: { old: 1 },
        outputs: { one: 1, two: 2 },
      });
      await history.completeArchive(_id, { one: 1, two: 2 }, { one: 1 });

      await history.rewrite(_id, {
        inputs: AWKWARD,
        outputs: { one: AWKWARD },
        archivedOutputs: { two: "$x" },
        archivedOutputData: { two: AWKWARD },
      });
      await history.rewrite(_id, {});

      expect(await history.read(_id)).toEqual({
        _id,
        launchedAt: NOW,
        inputs: AWKWARD,
        outputs: { one: AWKWARD, two: 2 },
        archived: {
          at: expect.any(Date),
          outputs: { one: 1, two: "$x" },
          outputData: { one: 1, two: AWKWARD },
        },
      });
    });

    it("rewrites fields of a Node", async () => {
      await add("a");
      await history.archive(id("a"), archivedRun({ nodes: [node("a")] }));

      await history.rewriteNodes([
        { _id: `${id("a")}:a`, fields: { state: AWKWARD } },
      ]);
      await history.rewriteNodes([]);

      expect(await history.readNode(id("a"), "a")).toEqual(
        node("a", { state: AWKWARD })
      );
    });
  });
}
