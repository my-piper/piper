import { MONGO_DB, MONGO_URL } from "consts/core";
import { Db, MongoClient } from "mongodb";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ulid } from "ulid";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../migrations/mongo");

// the indexes the lists page on (ADR 0028), after the artefacts' older one
const UP = [
  "000027_add_launch_artefacts_launch_index.up.json",
  "000037_add_projects_cursor_index.up.json",
  "000038_add_lists_cursor_indexes.up.json",
];

const COLLECTIONS = ["projects", "users", "assets", "launchArtefacts"];

const TOTAL = 300;

async function apply(db: Db, name: string) {
  const commands = JSON.parse(readFileSync(join(MIGRATIONS, name), "utf8"));
  for (const command of commands) {
    await db.command(command);
  }
}

// the stages of a query plan, depth first
function stages(plan: Record<string, unknown>): Record<string, unknown>[] {
  const inputs = [
    plan["inputStage"],
    ...((plan["inputStages"] as unknown[]) ?? []),
  ].filter(Boolean) as Record<string, unknown>[];
  return [plan, ...inputs.flatMap(stages)];
}

type Explained = {
  queryPlanner: { winningPlan: Record<string, unknown> };
  executionStats: { nReturned: number; totalDocsExamined: number };
};

describe("indexes that serve the sort of the paged lists (#962, #964)", () => {
  const client = new MongoClient(MONGO_URL);
  let db: Db;
  let cursors: string[];

  async function drop() {
    for (const name of COLLECTIONS) {
      await db
        .collection(name)
        .drop()
        .catch(() => undefined);
    }
  }

  beforeAll(async () => {
    await client.connect();
    db = client.db(MONGO_DB);
  });

  beforeEach(async () => {
    await drop();
    for (const name of COLLECTIONS) {
      await db.createCollection(name);
    }
    for (const name of UP) {
      await apply(db, name);
    }
    // item i is older than item i - 1; each cursor a ULID of its creation
    const now = Date.now();
    cursors = Array.from({ length: TOTAL }, (_, i) => ulid(now - i * 1000));
    const items = (fields: (i: number) => object) =>
      cursors.map((cursor, i) => ({ _id: `item-${i}`, cursor, ...fields(i) }));
    await db
      .collection<{ _id: string }>("projects")
      .insertMany(
        items((i) => ({ createdBy: { _id: `user-${i % 5}` }, team: null }))
      );
    await db
      .collection<{ _id: string }>("users")
      .insertMany(items((i) => ({ email: `user-${i}@example.com` })));
    await db.collection<{ _id: string }>("assets").insertMany(
      items((i) => ({
        createdBy: { _id: `user-${i % 5}` },
        type: i % 2 ? "image" : "video",
      }))
    );
    await db.collection<{ _id: string }>("launchArtefacts").insertMany(
      items((i) => ({
        launchedBy: { _id: `user-${i % 5}` },
        launch: `launch-${i % 7}`,
        type: i % 2 ? "image" : "video",
      }))
    );
  });

  afterAll(async () => {
    await drop();
    await client.close();
  });

  async function page(collection: string, filter: object, limit: number) {
    const explained = (await db
      .collection(collection)
      .find(filter)
      .sort({ cursor: -1 })
      .limit(limit)
      .explain("executionStats")) as unknown as Explained;
    const all = stages(explained.queryPlanner.winningPlan);
    return {
      stages: all.map(({ stage }) => stage),
      indexes: all.map(({ indexName }) => indexName).filter(Boolean),
      ...explained.executionStats,
    };
  }

  // the lists as their services filter them, each with its default page
  // size; `deep` is what a page after item 200 holds (the projects' access
  // filter is read from the documents, so that page examines more)
  const lists = [
    {
      list: "an admin's users",
      collection: "users",
      filter: {},
      limit: 30,
      index: "cursor_desc",
      deep: 30,
    },
    {
      list: "a user's assets",
      collection: "assets",
      filter: { "createdBy._id": "user-1" },
      limit: 30,
      index: "creator_cursor",
      deep: 20,
    },
    {
      list: "an admin's assets",
      collection: "assets",
      filter: {},
      limit: 30,
      index: "cursor_desc",
      deep: 30,
    },
    {
      list: "a user's artefacts",
      collection: "launchArtefacts",
      filter: { "launchedBy._id": "user-1" },
      limit: 20,
      index: "launcher_cursor",
      deep: 20,
    },
    {
      list: "an admin's artefacts",
      collection: "launchArtefacts",
      filter: {},
      limit: 20,
      index: "cursor_desc",
      deep: 20,
    },
    {
      list: "a user's own and Team projects",
      collection: "projects",
      filter: {
        $or: [{ "createdBy._id": "user-1" }, { team: { $in: ["team-1"] } }],
      },
      limit: 20,
      index: "cursor_desc",
    },
  ];

  it.each(lists)(
    "reads the first page of $list on $index without sorting in memory",
    async ({ collection, filter, limit, index }) => {
      const plan = await page(collection, filter, limit);

      expect(plan.stages).not.toContain("COLLSCAN");
      expect(plan.stages).not.toContain("SORT");
      expect(plan.indexes).toEqual([index]);
      expect(plan.nReturned).toBe(limit);
    }
  );

  // 99 items are older than item 200, every 5th of them one user's
  it.each(lists.filter(({ deep }) => deep !== undefined))(
    "reads a deep page of $list from the cursor on, not every newer one",
    async ({ collection, filter, limit, index, deep }) => {
      const plan = await page(
        collection,
        { ...filter, cursor: { $lt: cursors[200] } },
        limit
      );

      expect(plan.stages).not.toContain("SORT");
      expect(plan.indexes).toEqual([index]);
      expect(plan.nReturned).toBe(deep);
      expect(plan.totalDocsExamined).toBe(deep);
    }
  );

  it.each([
    { collection: "assets", owner: "createdBy._id", limit: 30 },
    { collection: "launchArtefacts", owner: "launchedBy._id", limit: 20 },
  ])(
    "reads a user's $collection of one type without sorting in memory",
    async ({ collection, owner, limit }) => {
      const plan = await page(
        collection,
        { [owner]: "user-1", type: "image" },
        limit
      );

      expect(plan.stages).not.toContain("COLLSCAN");
      expect(plan.stages).not.toContain("SORT");
    }
  );

  it("keeps a Launch's artefacts on the index by Launch", async () => {
    const plan = await page("launchArtefacts", { launch: "launch-1" }, 20);

    expect(plan.stages).not.toContain("SORT");
    expect(plan.indexes).toEqual(["launch_cursor"]);
  });

  it("drops the indexes on the way down", async () => {
    await apply(db, "000038_add_lists_cursor_indexes.down.json");
    await apply(db, "000037_add_projects_cursor_index.down.json");

    const names = Object.fromEntries(
      await Promise.all(
        COLLECTIONS.map(async (name) => [
          name,
          (await db.collection(name).indexes()).map((index) => index.name),
        ])
      )
    );
    expect(names).toEqual({
      projects: ["_id_"],
      users: ["_id_"],
      assets: ["_id_"],
      launchArtefacts: ["_id_", "launch_cursor"],
    });
  });
});

// the lists that page by a date and `_id` like Deploy versions (#967): the
// cursor is the `_id` of the last item, whose date the service looks up;
// `000039` also indexed the Batches, which `000040` drops (#895)
describe("indexes that serve the date and `_id` sort of the paged lists (#967)", () => {
  const client = new MongoClient(MONGO_URL);
  const MIGRATION = "000039_add_drafts_batches_page_indexes";
  const DATED = ["deployDrafts", "batches"];
  let db: Db;
  let dates: Date[];

  async function drop() {
    for (const name of DATED) {
      await db
        .collection(name)
        .drop()
        .catch(() => undefined);
    }
  }

  beforeAll(async () => {
    await client.connect();
    db = client.db(MONGO_DB);
  });

  beforeEach(async () => {
    await drop();
    for (const name of DATED) {
      await db.createCollection(name);
    }
    await apply(db, `${MIGRATION}.up.json`);
    // item i is older than item i - 1, every pair dated alike
    const now = Date.now();
    dates = Array.from(
      { length: TOTAL },
      (_, i) => new Date(now - Math.floor(i / 2) * 1000)
    );
    const id = (i: number) => `item-${String(TOTAL - i).padStart(4, "0")}`;
    await db.collection<{ _id: string }>("deployDrafts").insertMany(
      dates.map((draftedAt, i) => ({
        _id: id(i),
        draftedAt,
        project: { _id: `project-${i % 7}` },
      }))
    );
  });

  afterAll(async () => {
    await drop();
    await client.close();
  });

  // a page as the services ask for it: after item `after` when given
  async function page(
    collection: string,
    date: string,
    filter: object,
    limit: number,
    after?: number
  ) {
    const anchor =
      after === undefined
        ? {}
        : {
            [date]: { $lte: dates[after] },
            $or: [
              { [date]: { $lt: dates[after] } },
              {
                _id: { $lt: `item-${String(TOTAL - after).padStart(4, "0")}` },
              },
            ],
          };
    const explained = (await db
      .collection<{ _id: string }>(collection)
      .find({ ...filter, ...anchor })
      .sort({ [date]: -1, _id: -1 })
      .limit(limit)
      .explain("executionStats")) as unknown as Explained;
    const all = stages(explained.queryPlanner.winningPlan);
    return {
      stages: all.map(({ stage }) => stage),
      indexes: [...new Set(all.map(({ indexName }) => indexName))].filter(
        Boolean
      ),
      ...explained.executionStats,
    };
  }

  const lists = [
    {
      list: "an admin's Drafts",
      collection: "deployDrafts",
      date: "draftedAt",
      filter: {},
      index: "drafted_desc",
      deep: 20,
    },
  ];

  it.each(lists)(
    "reads the first page of $list on $index without sorting in memory",
    async ({ collection, date, filter, index }) => {
      const plan = await page(collection, date, filter, 20);

      expect(plan.stages).not.toContain("COLLSCAN");
      expect(plan.stages).not.toContain("SORT");
      expect(plan.indexes).toEqual([index]);
      expect(plan.nReturned).toBe(20);
    }
  );

  // 99 items are older than item 200, every 5th of them one user's
  it.each(lists)(
    "reads a deep page of $list from the anchor on, not every newer one",
    async ({ collection, date, filter, index, deep }) => {
      const plan = await page(collection, date, filter, 20, 200);

      expect(plan.stages).not.toContain("COLLSCAN");
      expect(plan.stages).not.toContain("SORT");
      expect(plan.indexes).toEqual([index]);
      expect(plan.nReturned).toBe(deep);
      // at most the anchor's twin, dated alike but listed before it
      expect(plan.totalDocsExamined).toBeLessThanOrEqual(deep + 1);
    }
  );

  it("drops the indexes on the way down", async () => {
    await apply(db, `${MIGRATION}.down.json`);

    const names = Object.fromEntries(
      await Promise.all(
        DATED.map(async (name) => [
          name,
          (await db.collection(name).indexes()).map((index) => index.name),
        ])
      )
    );
    expect(names).toEqual({ deployDrafts: ["_id_"], batches: ["_id_"] });
  });

  it("drops the Batches, and brings their indexes back on the way down", async () => {
    await apply(db, "000040_drop_batches.up.json");
    const dropped = await db.listCollections({ name: "batches" }).toArray();

    await apply(db, "000040_drop_batches.down.json");
    const restored = (await db.collection("batches").indexes()).map(
      (index) => index.name
    );
    await apply(db, `${MIGRATION}.down.json`);

    expect(dropped).toEqual([]);
    expect(restored).toEqual(["_id_", "created_desc", "creator_created"]);
  });
});
