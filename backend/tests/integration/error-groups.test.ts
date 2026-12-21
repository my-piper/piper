import { mongo, mongoClient } from "./runtime";
import { listErrorGroups } from "packages/launches/error-groups";
import { errorSignature } from "packages/launches/error-signature";
import { User, UserRole } from "models/user";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

const MIGRATIONS = join(__dirname, "../../../migrations/mongo");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const admin = new User({ _id: "admin-user", roles: [UserRole.admin] });

// messages whose signatures MongoDB must compute like errorSignature
const MESSAGES = [
  "Launch 0f6c4a2e-9b1d-4c3a-8e2f-7a6b5c4d3e2f failed",
  "Project 64f1a2b3c4d5e6f708192a3b not found",
  "Child launch summary (a1b2c3d4e5) failed: boom",
  "Bad pointer 0xDEADBEEF and 0x1f",
  "Request failed with status code 429 after 2.5 seconds",
  "Timeout after 30s",
  `Unknown model "gpt-9" for 'chat' and \`tools\``,
  String.raw`Invalid path "a\"cat" and 'it\'s' or "C:\\dir\\" 3`,
  'Unclosed "a\\" quote 7 and `b\\`c` 8',
  "Can't read the file, it doesn't exist",
  "node1 failed in v2, b-12 too",
  "  boom \n",
  'Ошибка 42 в "файл" — 🚀 3 times',
  `${"é".repeat(150)} 12 ${"x".repeat(100)}`,
  `${"y".repeat(1990)} 1234567890 "quoted"`,
  "",
];

type Failure = {
  node: string;
  message: string;
  cause?: string;
  signature?: string;
  kind?: string;
};
type Stored = {
  _id: string;
  failures?: Failure[];
  errors?: string[];
};

async function apply(name: string) {
  const db = mongoClient.db(mongo.launches.dbName);
  const commands = JSON.parse(readFileSync(join(MIGRATIONS, name), "utf8"));
  for (const command of commands) {
    await db.command(command);
  }
}

async function storedOf(_id: string): Promise<Stored> {
  return (await mongo.launches.findOne({ _id })) as unknown as Stored;
}

let run: string;

beforeEach(() => {
  run = `errors-${randomUUID()}`;
});

describe("migration 000041", () => {
  it("signs the failures of recent failed Launches as errorSignature does", async () => {
    const failures = MESSAGES.map((message, i) => ({
      node: `node-${i}`,
      message,
    }));
    await mongo.launches.insertOne({
      _id: `${run}-signed`,
      status: "error",
      launchedAt: new Date(Date.now() - DAY),
      failures: [
        ...failures,
        {
          node: "deploy",
          message: "Child launch x (ab12cd34ef) failed: 7",
          cause: "Quota 7",
        },
        { node: "user", message: "Bad input", kind: "user" },
      ],
    } as { _id: string });

    await apply("000041_sign_launch_failures.up.json");

    const stored = await storedOf(`${run}-signed`);
    expect(stored.failures).toEqual([
      ...failures.map((failure) => ({
        ...failure,
        signature: errorSignature(failure.message),
        kind: "app",
      })),
      {
        node: "deploy",
        message: "Child launch x (ab12cd34ef) failed: 7",
        cause: "Quota 7",
        signature: "Quota <n>",
        kind: "app",
      },
      {
        node: "user",
        message: "Bad input",
        kind: "user",
        signature: "Bad input",
      },
    ]);
  });

  it("turns the errors of a Launch with no failures into failures with no Node", async () => {
    await mongo.launches.insertOne({
      _id: `${run}-errors`,
      status: "error",
      launchedAt: new Date(Date.now() - DAY),
      errors: ["Upstream 503", "Second"],
    } as { _id: string });

    await apply("000041_sign_launch_failures.up.json");

    expect((await storedOf(`${run}-errors`)).failures).toEqual([
      {
        node: "",
        message: "Upstream 503",
        signature: "Upstream <n>",
        kind: "app",
      },
      { node: "", message: "Second", signature: "Second", kind: "app" },
    ]);
  });

  it("leaves other Launches as they are", async () => {
    const old = {
      _id: `${run}-old`,
      status: "error",
      launchedAt: new Date(Date.now() - 100 * DAY),
      failures: [{ node: "a", message: "Old 1" }],
    };
    const done = {
      _id: `${run}-done`,
      status: "done",
      launchedAt: new Date(Date.now() - DAY),
      errors: [],
    };
    await mongo.launches.insertMany([old, done] as { _id: string }[]);

    await apply("000041_sign_launch_failures.up.json");

    expect(await storedOf(old._id)).toEqual(old);
    expect(await storedOf(done._id)).toEqual(done);
  });

  it("adds the index of a Project's Launches by status, and drops it on the way down", async () => {
    await apply("000041_sign_launch_failures.up.json");
    const added = (await mongo.launches.indexes()).map(({ name }) => name);

    await apply("000041_sign_launch_failures.down.json");

    const dropped = (await mongo.launches.indexes()).map(({ name }) => name);
    expect(added).toContain("project_status_launched");
    expect(dropped).not.toContain("project_status_launched");
  });
});

describe("a Project's Error Groups", () => {
  let project: string;
  // one instant for every fixture and the read, so the period's boundary
  // never falls between them
  let now: Date;

  // a Launch of the Project that failed `hoursAgo`
  function failed(
    name: string,
    hoursAgo: number,
    failures: Failure[] | null,
    changes: object = {}
  ) {
    return {
      _id: `${run}-${name}`,
      project: { _id: project },
      status: "error",
      launchedAt: new Date(now.getTime() - hoursAgo * HOUR),
      ...(failures ? { failures } : { errors: ["The launch was abandoned"] }),
      ...changes,
    };
  }

  const timeout = (
    seconds: number,
    title = "Summarize"
  ): Failure & {
    nodeTitle: string;
  } => ({
    node: "summarize",
    nodeTitle: title,
    message: `Timeout after ${seconds}s`,
    signature: "Timeout after <n>s",
    kind: "app",
  });

  beforeEach(async () => {
    now = new Date();
    project = `${run}-project`;
    await mongo.projects.insertOne({
      _id: project,
      title: "Errors",
      createdBy: { _id: "admin-user" },
    } as { _id: string });
  });

  it("groups failed Launches by Node, signature and kind, the most frequent first", async () => {
    await mongo.launches.insertMany([
      failed("a", 1, [timeout(30, "Summarize text"), timeout(31)], {
        calledVia: "api",
        deploy: { prefix: null, slug: "s" },
      }),
      failed("b", 5, [timeout(10)], { parent: "p", calledVia: "child" }),
      failed("c", 3, [
        {
          node: "summarize",
          message: "Bad input",
          signature: "Bad input",
          kind: "user",
        },
      ]),
      failed("d", 2, null),
      failed("interrupted", 1, [timeout(5)], { status: "interrupted" }),
      failed("old", 30, [timeout(5)]),
      { ...failed("other", 1, [timeout(5)]), project: { _id: "other" } },
    ] as { _id: string }[]);

    const errors = await listErrorGroups(
      admin,
      project,
      { period: "24h", origin: "all" },
      now
    );

    expect(JSON.parse(JSON.stringify(errors))).toEqual({
      keepDays: 7,
      since: expect.any(String),
      failedLaunches: 4,
      groups: [
        {
          node: "summarize",
          nodeTitle: "Summarize text",
          signature: "Timeout after <n>s",
          kind: "app",
          sample: "Timeout after 30s",
          summary: "Timeout after 30s",
          launches: 2,
          firstSeen: expect.any(String),
          lastSeen: expect.any(String),
          origins: ["api", "child"],
        },
        {
          node: "",
          signature: "The launch was abandoned",
          kind: "app",
          sample: "The launch was abandoned",
          summary: "The launch was abandoned",
          launches: 1,
          firstSeen: expect.any(String),
          lastSeen: expect.any(String),
          origins: ["ui"],
        },
        {
          node: "summarize",
          signature: "Bad input",
          kind: "user",
          sample: "Bad input",
          summary: "Bad input",
          launches: 1,
          firstSeen: expect.any(String),
          lastSeen: expect.any(String),
          origins: ["ui"],
        },
      ],
    });
    const [group] = errors.groups;
    expect(group.lastSeen.getTime() - group.firstSeen.getTime()).toBe(4 * HOUR);
  });

  it("sums a group up by the latest failure's root cause, with short ids", async () => {
    const task = "918113d6-d2c4-45b0-aafa-168369161982";
    const nested = (cause?: string): Failure => ({
      node: "deploy",
      message: `Child launch nested_1 (0339aa63d7) failed: Child launch nested_2 (5f1e2d3c4b) failed: Generation failed for task ${task}`,
      ...(cause && { cause }),
      signature: "Generation failed",
      kind: "app",
    });
    await mongo.launches.insertMany([
      failed("old", 2, [nested()]),
      failed("new", 1, [nested(`Generation failed for task ${task}`)]),
    ] as { _id: string }[]);

    const errors = await listErrorGroups(
      admin,
      project,
      { period: "24h", origin: "all" },
      now
    );

    expect(errors.groups.map(({ summary }) => summary)).toEqual([
      "Generation failed for task 918113d6…",
    ]);
    expect(errors.groups[0].sample).toBe(nested().message);
  });

  it("counts only the Child Launches when called", async () => {
    await mongo.launches.insertMany([
      failed("a", 1, [timeout(30)]),
      failed("b", 2, [timeout(10)], { parent: "p", calledVia: "child" }),
    ] as { _id: string }[]);

    const errors = await listErrorGroups(
      admin,
      project,
      { period: "24h", origin: "called" },
      now
    );

    expect(errors.failedLaunches).toBe(1);
    expect(
      errors.groups.map(({ origins, launches }) => ({ origins, launches }))
    ).toEqual([{ origins: ["child"], launches: 1 }]);
  });

  it("counts the failed Launches and their groups from the same read", async () => {
    await mongo.launches.insertMany([
      failed("a", 1, [timeout(30)]),
      failed("b", 2, [timeout(10)]),
      failed("c", 3, null),
    ] as { _id: string }[]);

    const errors = await listErrorGroups(
      admin,
      project,
      { period: "24h", origin: "all" },
      now
    );

    expect(errors.failedLaunches).toBe(3);
    expect(errors.groups.map(({ launches }) => launches)).toEqual([2, 1]);
    expect(errors.since.getTime()).toBeLessThanOrEqual(
      now.getTime() - 3 * HOUR
    );
  });
});
