import "./runtime";
import mongo from "app/mongo";
import redis from "app/redis";
import { deployStore } from "packages/deploy/mongo-redis-store";
import { liveDeploy } from "packages/deploy";
import { migrateLocalizedText, TextChange } from "packages/localized-text";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Stored = { _id: string; [field: string]: unknown };

const TITLE = "en=My project;ru=Мой проект";
const OPTION = "a|en=A;ru=А";
const ADDRESS = { prefix: "jane", slug: "my-api" };

const COLLECTIONS = [
  "projects",
  "nodes",
  "nodePackages",
  "tagColors",
  "deploys",
  "deployDrafts",
  "deployAddresses",
  "pipelineSnapshots",
] as const;

function pipeline() {
  return {
    name: TITLE,
    tags: ["en=cheap;ru=дешево"],
    inputs: {
      mode: { type: "string", enum: [OPTION], title: "en=Mode;ru=Режим" },
    },
    nodes: {},
  };
}

function project(_id: string, extra: object = {}) {
  return {
    _id,
    revision: `${_id}-1`,
    title: TITLE,
    tags: ["en=cheap;ru=дешево"],
    createdBy: { _id: "jane" },
    pipeline: pipeline(),
    launchRequest: { inputs: { mode: OPTION }, nodes: {} },
    ...extra,
  };
}

function reporter() {
  return {
    changed: vi.fn<(store: string, id: string, c: TextChange[]) => void>(),
    renamed: vi.fn(),
    colorDropped: vi.fn(),
    skipped: vi.fn(),
  };
}

async function insert(name: (typeof COLLECTIONS)[number], documents: Stored[]) {
  await mongo[name].insertMany(documents as never[]);
}

async function dump() {
  const all: Record<string, unknown> = {
    live: await redis.get(liveDeploy(ADDRESS)),
  };
  for (const name of COLLECTIONS) {
    all[name] = await mongo[name].find({}).sort({ _id: 1 }).toArray();
  }
  return all;
}

beforeEach(async () => {
  for (const name of COLLECTIONS) {
    await mongo[name].deleteMany({});
  }
  await redis.flushDb();

  const deploy = {
    _id: "v1",
    ...ADDRESS,
    version: 1,
    pipeline: pipeline(),
    launchRequest: { inputs: { mode: OPTION }, nodes: {} },
    project: { _id: "p1", title: TITLE, createdBy: { _id: "jane" } },
  };
  await insert("projects", [
    project("p0", { title: "my PROJECT", tags: [], pipeline: {} }),
    project("p1"),
  ]);
  await insert("nodes", [
    { _id: "n1", version: 1, title: "en=Node;ru=Узел", inputs: {} },
  ]);
  await insert("nodePackages", [
    { _id: "fal", version: 1, title: "en=Fal;ru=Фал" },
  ]);
  await insert("tagColors", [
    { _id: "en=cheap;ru=дешево", color: "red" },
    { _id: "en=cheap;ru=дёшево", color: "blue" },
  ]);
  await insert("deploys", [deploy]);
  await insert("deployDrafts", [
    { ...deploy, _id: "jane/my-api", draftedAt: new Date(0) },
  ]);
  await insert("deployAddresses", [
    { _id: "jane/my-api", ...ADDRESS, project: "p1", versions: ["v1"] },
  ]);
  await insert("pipelineSnapshots", [{ _id: "hash", pipeline: pipeline() }]);
  await deployStore.setLive(ADDRESS, JSON.stringify(deploy));
});

describe("migrating Localized Text (#958)", () => {
  it("writes nothing without apply, but reports the same changes", async () => {
    const before = await dump();
    const dry = reporter();
    const real = reporter();

    await migrateLocalizedText(false, dry);
    const after = await dump();
    await migrateLocalizedText(true, real);

    expect(after).toEqual(before);
    expect(dry.changed.mock.calls).toEqual(real.changed.mock.calls);
    expect(dry.renamed.mock.calls).toEqual(real.renamed.mock.calls);
    expect(dry.colorDropped.mock.calls).toEqual(real.colorDropped.mock.calls);
  });

  it("converts the stores and the live copy, and leaves history", async () => {
    const report = reporter();

    await migrateLocalizedText(true, report);

    const english = {
      name: "My project",
      tags: ["cheap"],
      inputs: { mode: { type: "string", enum: ["a|A"], title: "Mode" } },
      nodes: {},
    };
    const stored = await mongo.projects.findOne<Stored>({ _id: "p1" });
    expect(stored).toMatchObject({
      title: "My project (2)",
      tags: ["cheap"],
      pipeline: { ...english, name: "My project (2)" },
      launchRequest: { inputs: { mode: "a" } },
    });
    expect(stored.revision).not.toBe("p1-1");
    const deploy = {
      pipeline: english,
      launchRequest: { inputs: { mode: "a" } },
      project: { _id: "p1", title: "My project", createdBy: { _id: "jane" } },
    };
    expect(await mongo.deploys.findOne({})).toMatchObject(deploy);
    expect(await mongo.deployDrafts.findOne({})).toMatchObject(deploy);
    expect(JSON.parse(await deployStore.getLive(ADDRESS))).toMatchObject(
      deploy
    );
    expect(await mongo.nodes.findOne({})).toMatchObject({ title: "Node" });
    expect(await mongo.nodePackages.findOne({})).toMatchObject({
      title: "Fal",
    });
    expect(await mongo.tagColors.find({}).toArray()).toEqual([
      { _id: "cheap", color: "red" },
    ]);
    expect(await mongo.pipelineSnapshots.findOne({})).toMatchObject({
      pipeline: pipeline(),
    });
    expect(report.renamed.mock.calls).toEqual([
      ["p1", "My project", "My project (2)"],
    ]);
    expect(report.colorDropped).toHaveBeenCalledOnce();
    expect(report.skipped).not.toHaveBeenCalled();
  });

  it("changes nothing the second time", async () => {
    await migrateLocalizedText(true, reporter());
    const before = await dump();
    const report = reporter();

    await migrateLocalizedText(true, report);

    expect(report.changed).not.toHaveBeenCalled();
    expect(await dump()).toEqual(before);
  });

  it("skips a Project saved after it was read", async () => {
    const report = reporter();
    const updateOne = mongo.projects.updateOne.bind(mongo.projects);
    vi.spyOn(mongo.projects, "updateOne").mockImplementationOnce(
      async (...args) => {
        await updateOne({ _id: "p1" }, { $set: { revision: "p1-2" } });
        return await updateOne(...(args as Parameters<typeof updateOne>));
      }
    );

    await migrateLocalizedText(true, report);

    expect(report.skipped.mock.calls).toEqual([["projects", "p1"]]);
    expect(await mongo.projects.findOne({ _id: "p1" })).toMatchObject({
      revision: "p1-2",
      title: TITLE,
    });
  });

  it("skips a Node published again under the same version", async () => {
    const report = reporter();
    const updateOne = mongo.nodes.updateOne.bind(mongo.nodes);
    vi.spyOn(mongo.nodes, "updateOne").mockImplementationOnce(
      async (...args) => {
        await updateOne({ _id: "n1" }, { $set: { title: "Published" } });
        return await updateOne(...(args as Parameters<typeof updateOne>));
      }
    );

    await migrateLocalizedText(true, report);

    expect(report.skipped.mock.calls).toEqual([["nodes", "n1"]]);
    expect(await mongo.nodes.findOne({ _id: "n1" })).toMatchObject({
      title: "Published",
    });
  });

  it("keeps a live copy that a deploy replaced meanwhile", async () => {
    const from = await deployStore.getLive(ADDRESS);
    await deployStore.setLive(ADDRESS, "{}");

    const replaced = await deployStore.replaceLive(ADDRESS, from, "[]");

    expect(replaced).toBe(false);
    expect(await deployStore.getLive(ADDRESS)).toBe("{}");
  });
});
