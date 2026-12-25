import { mongo } from "./runtime";
import { deployStore } from "packages/deploy/mongo-redis-store";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

// The admin's Drafts page by their date and `_id` (#967, ADR 0028) on the
// real Mongo: Drafts dated alike are split between pages by `_id`, so paging
// through the list answers every Draft once, in order.

// three items at each of four times; `_id`s out of insertion order
const TIMES = [4, 3, 2, 1].map((day) => new Date(Date.UTC(2026, 0, day)));
const IDS = ["b", "c", "a"];

// newest first, items dated alike by descending `_id`
const ORDER = TIMES.flatMap((_, t) =>
  [...IDS]
    .sort()
    .reverse()
    .map((id) => `${id}${t}`)
);

async function clear() {
  await mongo.deployDrafts.deleteMany({});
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

  it("counts the Drafts of every Project", async () => {
    const count = await deployStore.countDrafts();

    expect(count).toBe(ORDER.length);
  });

  it("lists every Draft of a Project unpaged", async () => {
    const all = await deployStore.listDrafts({ project: "project-1" });

    expect(all.map(({ _id }) => _id)).toEqual(ORDER);
  });
});
