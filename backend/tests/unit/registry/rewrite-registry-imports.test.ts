import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  mongo: {
    projects: { find: vi.fn(), updateOne: vi.fn() },
    deploys: { find: vi.fn(), updateOne: vi.fn() },
  },
}));

vi.mock("app/mongo", () => ({ default: doubles.mongo }));

const { rewriteRegistryImports } = await import(
  "packages/registry/rewrite-registry-imports"
);

const HOSTS = ["http://registry:8085"];
const EDITED =
  'import { next } from "http://registry:8085/artworks/3/node.js";';
const MIGRATED = 'import { next } from "registry:artworks@3/node.js";';

function stored(documents: object[]) {
  return async function* () {
    yield* documents;
  };
}

beforeEach(() => {
  for (const collection of Object.values(doubles.mongo)) {
    collection.find.mockReset();
    collection.updateOne.mockReset();
  }
  doubles.mongo.projects.find.mockImplementation(
    stored([
      { _id: "project-1", pipeline: { nodes: { edited: { script: EDITED } } } },
      { _id: "project-2", pipeline: { nodes: { inline: { script: "x" } } } },
    ])
  );
  doubles.mongo.deploys.find.mockImplementation(
    stored([
      { _id: "deploy-1", pipeline: { nodes: { a: { script: EDITED } } } },
    ])
  );
});

describe("rewriting registry imports of stored scripts", () => {
  it("reports and writes each document whose scripts import from a host", async () => {
    const changed = vi.fn();

    await rewriteRegistryImports(HOSTS, true, changed);

    expect(changed.mock.calls).toEqual([
      ["projects", "project-1", ["edited"]],
      ["deploys", "deploy-1", ["a"]],
    ]);
    expect(doubles.mongo.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-1" },
      { $set: { "pipeline.nodes.edited.script": MIGRATED } }
    );
    expect(doubles.mongo.deploys.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "deploy-1" },
      { $set: { "pipeline.nodes.a.script": MIGRATED } }
    );
  });

  it("only reports without apply", async () => {
    const changed = vi.fn();

    await rewriteRegistryImports(HOSTS, false, changed);

    expect(changed).toHaveBeenCalledTimes(2);
    expect(doubles.mongo.projects.updateOne).not.toHaveBeenCalled();
    expect(doubles.mongo.deploys.updateOne).not.toHaveBeenCalled();
  });
});
