import { mongo } from "./runtime";
import { deployStore } from "packages/deploy/mongo-redis-store";
import { listBatches } from "packages/batches/list-batches";
import { User, UserRole } from "models/user";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

// The admin's Drafts and the Batches page by their date and `_id` (#967, ADR
// 0028) on the real Mongo: items dated alike are split between pages by
// `_id`, so paging through the list answers every item once, in order.

// three items at each of four times; `_id`s out of insertion order
const TIMES = [4, 3, 2, 1].map((day) => new Date(Date.UTC(2026, 0, day)));
const IDS = ["b", "c", "a"];

const ADMIN = new User({ _id: "admin-user", roles: [UserRole.admin] });
const OWNER = new User({ _id: "owner-user", roles: [] });

// newest first, items dated alike by descending `_id`
const ORDER = TIMES.flatMap((_, t) =>
  [...IDS]
    .sort()
    .reverse()
    .map((id) => `${id}${t}`)
);

async function clear() {
  await mongo.deployDrafts.deleteMany({});
  await mongo.batches.deleteMany({});
}

beforeEach(async () => {
  await clear();
  const items = TIMES.flatMap((at, t) =>
    IDS.map((id) => ({ _id: `${id}${t}`, at }))
  );
  await mongo.deployDrafts.insertMany(
    items.map(({ _id, at }) => ({
      _id,
      slug: _id,
      draftedAt: at,
      project: { _id: "project-1", title: "Project" },
      pipeline: { nodes: {} },
    }))
  );
  await mongo.batches.insertMany(
    items.map(({ _id, at }, i) => ({
      _id,
      createdAt: at,
      createdBy: { _id: i % 2 ? "owner-user" : "other-user" },
      title: _id,
    }))
  );
});

afterAll(clear);

// every page of `limit`, each after the last `_id` of the one before, until
// a short one
async function pages(
  read: (cursor: string | undefined) => Promise<{ _id: string }[]>,
  limit: number
) {
  const all: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await read(cursor);
    all.push(...page.map(({ _id }) => _id));
    if (page.length < limit) {
      return all;
    }
    cursor = page.at(-1)._id;
  }
}

describe("every Project's Drafts", () => {
  it("pages through every Draft once, newest first and ties by `_id`", async () => {
    const all = await pages(
      (after) => deployStore.listDrafts({ ...(after && { after }), limit: 5 }),
      5
    );

    expect(all).toEqual(ORDER);
  });

  it("lists rows without the Pipeline", async () => {
    const [first] = await deployStore.listDrafts({ limit: 1 });

    expect(first._id).toBe(ORDER[0]);
    expect(first.pipeline).toBeUndefined();
  });

  it("lists nothing after a Draft that doesn't exist", async () => {
    const page = await deployStore.listDrafts({ after: "gone", limit: 5 });

    expect(page).toEqual([]);
  });

  it("lists every Draft of a Project unpaged", async () => {
    const all = await deployStore.listDrafts({ project: "project-1" });

    expect(all.map(({ _id }) => _id)).toEqual(ORDER);
  });
});

describe("Batches", () => {
  it("pages an admin through every Batch once, newest first and ties by `_id`", async () => {
    const all = await pages(
      (cursor) => listBatches(ADMIN, { cursor, limit: 5 }),
      5
    );

    expect(all).toEqual(ORDER);
  });

  it("pages a user through their own Batches only", async () => {
    const own = (
      await mongo.batches
        .find({ "createdBy._id": "owner-user" }, { projection: { _id: 1 } })
        .toArray()
    ).map(({ _id }) => _id);

    const all = await pages(
      (cursor) => listBatches(OWNER, { cursor, limit: 2 }),
      2
    );

    expect(all).toEqual(ORDER.filter((_id) => own.includes(_id)));
  });

  it("lists nothing after another user's Batch", async () => {
    const [other] = await mongo.batches
      .find({ "createdBy._id": "other-user" })
      .toArray();

    const page = await listBatches(OWNER, { cursor: other._id });

    expect(page).toEqual([]);
  });
});
