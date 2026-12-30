import { ConflictError, DataError, NotFoundError } from "types/errors";
import { User, UserRole } from "models/user";
import { launchRequestFixture, pipelineFixture } from "../../fixtures/pipeline";
import { beforeEach, describe, expect, it, vi } from "vitest";

const doubles = vi.hoisted(() => ({
  projects: {
    findOne: vi.fn(),
    find: vi.fn(),
    insertOne: vi.fn(),
    deleteOne: vi.fn(),
  },
  projectsCursor: { limit: vi.fn(), toArray: vi.fn() },
  teams: { findOne: vi.fn() },
  testCases: { find: vi.fn(), insertMany: vi.fn(), deleteMany: vi.fn() },
  testCasesCursor: { sort: vi.fn(), toArray: vi.fn() },
}));

vi.mock("app/mongo", () => ({
  default: {
    projects: doubles.projects,
    teams: doubles.teams,
    testCases: doubles.testCases,
  },
}));

vi.mock("app/redis", () => ({ default: {} }));
// imported with the Test Case service; cloning touches no files
vi.mock("app/storage", () => ({}));

const { cloneProject } = await import("packages/projects/clone-project");

const OWNER = new User({ _id: "owner-user" });
const MEMBER = new User({ _id: "member-user" });
const ADMIN = new User({ _id: "admin-user", roles: [UserRole.admin] });

function stored(overrides: object = {}) {
  return {
    _id: "source-1",
    title: "Source project",
    revision: "source-revision",
    cursor: "source-cursor",
    createdAt: new Date("2025-01-01T00:00:00.000Z"),
    createdBy: { _id: "owner-user" },
    team: { _id: "team-1" },
    tags: ["alpha", "beta"],
    group: "Drafts",
    pipeline: pipelineFixture(),
    launchRequest: launchRequestFixture(),
    deploy: { _id: "deploy-1" },
    ...overrides,
  };
}

function takenTitles(...titles: string[]) {
  doubles.projects.find.mockReturnValue(doubles.projectsCursor);
  doubles.projectsCursor.limit.mockReturnValue(doubles.projectsCursor);
  doubles.projectsCursor.toArray.mockImplementation(async () => []);
  doubles.projects.find.mockImplementation((query: { title: string }) => ({
    limit: () => ({
      toArray: async () =>
        titles.includes(query.title) ? [{ _id: "existing" }] : [],
    }),
  }));
}

function inserted() {
  return doubles.projects.insertOne.mock.calls[0][0];
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00.000Z") });
  doubles.projects.findOne.mockResolvedValue(stored());
  doubles.projects.insertOne.mockResolvedValue({ acknowledged: true });
  doubles.teams.findOne.mockResolvedValue({
    _id: "team-1",
    members: ["owner-user", "member-user"],
  });
  takenTitles();
  doubles.testCases.find.mockReturnValue(doubles.testCasesCursor);
  doubles.testCasesCursor.sort.mockReturnValue(doubles.testCasesCursor);
  doubles.testCasesCursor.toArray.mockResolvedValue([]);
});

describe("cloning a Project", () => {
  it("starts the clone of a locked Project unlocked", async () => {
    doubles.projects.findOne.mockResolvedValue(
      stored({
        lock: { createdBy: { _id: "admin-user" }, createdAt: new Date() },
      })
    );

    await cloneProject(OWNER, "source-1", { title: "Locked copy" });

    expect(inserted()).not.toHaveProperty("lock");
  });

  it("copies the pipeline under the new title and leaves the Deploy behind", async () => {
    const clone = await cloneProject(OWNER, "source-1", {
      title: " Fresh title ",
    });

    expect(clone._id).not.toBe("source-1");
    expect(inserted()).toMatchObject({
      _id: clone._id,
      title: "Fresh title",
      createdBy: { _id: "owner-user" },
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      tags: ["alpha", "beta"],
      group: "Drafts",
      launchRequest: launchRequestFixture(),
      pipeline: { ...pipelineFixture(), name: "Fresh title" },
    });
    expect(inserted().revision).not.toBe("source-revision");
    expect(inserted().cursor).not.toBe("source-cursor");
    expect(inserted()).not.toHaveProperty("deploy");
  });

  it("clones a Project whose Node has cached outputs and no inputs", async () => {
    const launchRequest = {
      inputs: {},
      nodes: { echo_node: { outputs: { result: "cached" } } },
    };
    doubles.projects.findOne.mockResolvedValue(stored({ launchRequest }));

    await cloneProject(OWNER, "source-1", { title: "Cached copy" });

    expect(inserted().launchRequest).toEqual(launchRequest);
  });

  it("starts the clone without the source's concurrency scope", async () => {
    const pipeline = {
      ...pipelineFixture(),
      deploy: {
        slug: "source_api",
        scope: { id: "shared_scope", activated: true, maxConcurrent: 2 },
      },
    };
    doubles.projects.findOne.mockResolvedValue(
      stored({ pipeline, scope: { id: "shared_scope", maxConcurrent: 2 } })
    );

    await cloneProject(OWNER, "source-1", { title: "Scoped copy" });

    expect(inserted()).not.toHaveProperty("scope");
    expect(inserted().pipeline.deploy).toEqual({ slug: "source_api" });
  });

  it("makes the clone personal by default", async () => {
    await cloneProject(MEMBER, "source-1", { title: "Fresh title" });

    expect(inserted()).not.toHaveProperty("team");
    expect(inserted().createdBy).toEqual({ _id: "member-user" });
  });

  it.each([
    { user: OWNER, id: "owner-user" },
    { user: MEMBER, id: "member-user" },
    { user: ADMIN, id: "admin-user" },
  ])("lets $id open the source and own the clone", async ({ user, id }) => {
    await cloneProject(user, "source-1", { title: "Fresh title" });

    expect(inserted().createdBy).toEqual({ _id: id });
  });

  it("hides a source the user may not open", async () => {
    doubles.teams.findOne.mockResolvedValue(null);

    const cloning = cloneProject(new User({ _id: "other-user" }), "source-1");

    await expect(cloning).rejects.toBeInstanceOf(NotFoundError);
    expect(doubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it("hides a missing source", async () => {
    doubles.projects.findOne.mockResolvedValue(null);

    const cloning = cloneProject(OWNER, "missing");

    await expect(cloning).rejects.toBeInstanceOf(NotFoundError);
    expect(doubles.projects.insertOne).not.toHaveBeenCalled();
  });
});

describe("the Team of a clone", () => {
  it("assigns a Team the user is a member of", async () => {
    await cloneProject(MEMBER, "source-1", {
      title: "Fresh title",
      team: { _id: "team-1" },
    });

    expect(inserted().team).toEqual({ _id: "team-1" });
  });

  it("lets an admin pick any Team", async () => {
    doubles.teams.findOne.mockResolvedValue({ _id: "team-2", members: [] });

    await cloneProject(ADMIN, "source-1", {
      title: "Fresh title",
      team: { _id: "team-2" },
    });

    expect(inserted().team).toEqual({ _id: "team-2" });
  });

  it.each([
    { kind: "unknown", found: null },
    { kind: "foreign", found: { _id: "team-3", members: ["someone"] } },
  ])("rejects a $kind Team", async ({ found }) => {
    doubles.teams.findOne.mockResolvedValue(found);

    const cloning = cloneProject(OWNER, "source-1", {
      title: "Fresh title",
      team: { _id: "team-3" },
    });

    await expect(cloning).rejects.toBeInstanceOf(DataError);
    expect(doubles.projects.insertOne).not.toHaveBeenCalled();
  });
});

describe("the title of a clone", () => {
  it.each([
    { title: "abc", message: "Project title must have 5 to 160 characters" },
    {
      title: "   ab   ",
      message: "Project title must have 5 to 160 characters",
    },
    {
      title: "a".repeat(161),
      message: "Project title must have 5 to 160 characters",
    },
    { title: 12345, message: "Project title must be a string" },
  ])("rejects the title $title", async ({ title, message }) => {
    const cloning = cloneProject(OWNER, "source-1", {
      title: title as string,
    });

    await expect(cloning).rejects.toThrow(message);
    expect(doubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it("refuses a title the user already has", async () => {
    takenTitles("Fresh title");

    const cloning = cloneProject(OWNER, "source-1", { title: "Fresh title" });

    await expect(cloning).rejects.toBeInstanceOf(ConflictError);
    expect(doubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    { taken: [], title: "Source project (copy)" },
    {
      taken: ["Source project (copy)"],
      title: "Source project (copy 2)",
    },
    {
      taken: ["Source project (copy)", "Source project (copy 2)"],
      title: "Source project (copy 3)",
    },
  ])("names the clone $title without a title", async ({ taken, title }) => {
    takenTitles(...taken);

    const clone = await cloneProject(OWNER, "source-1");

    expect(clone.title).toBe(title);
    expect(inserted().pipeline.name).toBe(title);
    expect(inserted().title).toBe(title);
  });

  it("cuts a long source title to 160 characters", async () => {
    doubles.projects.findOne.mockResolvedValue(
      stored({ title: "x".repeat(160) })
    );

    const clone = await cloneProject(OWNER, "source-1");

    expect(clone.title).toBe("x".repeat(160 - " (copy)".length) + " (copy)");
  });
});

describe("the Environment of a clone", () => {
  const environment = {
    variables: { SECRET: "enc-1", SHOWN: "plain", RETRIES: 3, FLAG: true },
    visible: ["SHOWN"],
    bindings: { OTHER: "GLOBAL" },
  };

  it.each([
    { user: OWNER, kind: "the owner" },
    { user: ADMIN, kind: "an admin" },
  ])("gives $kind the stored Environment whole", async ({ user }) => {
    doubles.projects.findOne.mockResolvedValue(stored({ environment }));

    await cloneProject(user, "source-1", { title: "Fresh title" });

    expect(inserted().environment).toMatchObject(environment);
  });

  it("drops the Secret Variables for a Team member", async () => {
    doubles.projects.findOne.mockResolvedValue(stored({ environment }));

    await cloneProject(MEMBER, "source-1", { title: "Fresh title" });

    expect(inserted().environment).toMatchObject({
      variables: { SHOWN: "plain", RETRIES: 3, FLAG: true },
      visible: ["SHOWN"],
      bindings: { OTHER: "GLOBAL" },
    });
    expect(inserted().environment.variables).not.toHaveProperty("SECRET");
  });

  it("stores no Environment when the source has none", async () => {
    await cloneProject(OWNER, "source-1", { title: "Fresh title" });

    expect(inserted()).not.toHaveProperty("environment");
  });
});

describe("storing a clone", () => {
  it("turns a duplicate title from a race into a conflict", async () => {
    const { MongoServerError } = await import("mongodb");
    doubles.projects.insertOne.mockRejectedValue(
      new MongoServerError({
        message: "duplicate",
        code: 11000,
        keyPattern: { "createdBy._id": 1, title: 1 },
      })
    );

    const cloning = cloneProject(OWNER, "source-1", { title: "Fresh title" });

    await expect(cloning).rejects.toBeInstanceOf(ConflictError);
  });

  it("takes the next copy title when a race takes the generated one", async () => {
    const { MongoServerError } = await import("mongodb");
    doubles.projects.insertOne.mockRejectedValueOnce(
      new MongoServerError({
        message: "duplicate",
        code: 11000,
        keyPattern: { "createdBy._id": 1, title: 1 },
      })
    );

    const clone = await cloneProject(OWNER, "source-1");

    expect(doubles.projects.insertOne).toHaveBeenCalledTimes(2);
    expect(clone._id).toBeDefined();
  });

  it("gives up on generated titles after a few races", async () => {
    const { MongoServerError } = await import("mongodb");
    doubles.projects.insertOne.mockRejectedValue(
      new MongoServerError({
        message: "duplicate",
        code: 11000,
        keyPattern: { "createdBy._id": 1, title: 1 },
      })
    );

    const cloning = cloneProject(OWNER, "source-1");

    await expect(cloning).rejects.toBeInstanceOf(ConflictError);
    expect(doubles.projects.insertOne).toHaveBeenCalledTimes(5);
  });
});

describe("the Test Cases of a clone", () => {
  const sourceCases = [
    {
      _id: "01J00000000000000000000001",
      project: "source-1",
      name: "Defaults",
      description: "The happy path",
      inputs: { enabled: false, count: 0, text: "a|b" },
      checks: [{ output: "result", kind: "equals", expected: '{"a":1}' }],
      createdAt: new Date("2025-02-01T00:00:00.000Z"),
      createdBy: { _id: "owner-user" },
      updatedAt: new Date("2025-03-01T00:00:00.000Z"),
    },
    {
      _id: "01J00000000000000000000002",
      project: "source-1",
      name: "Empty",
      inputs: {},
      checks: [],
      createdAt: new Date("2025-02-02T00:00:00.000Z"),
      createdBy: { _id: "owner-user" },
      updatedAt: new Date("2025-02-02T00:00:00.000Z"),
    },
  ];

  it("copies them to the clone under new ids in the same order", async () => {
    doubles.testCasesCursor.toArray.mockResolvedValue(sourceCases);

    const clone = await cloneProject(MEMBER, "source-1", {
      title: "Fresh title",
    });

    const copies = doubles.testCases.insertMany.mock.calls[0][0];
    const copied = {
      project: clone._id,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      createdBy: { _id: "member-user" },
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    };
    expect(doubles.testCases.find).toHaveBeenCalledExactlyOnceWith({
      project: "source-1",
    });
    expect(doubles.testCasesCursor.sort).toHaveBeenCalledWith({ _id: 1 });
    expect(copies).toEqual([
      { ...sourceCases[0], ...copied, _id: expect.any(String) },
      { ...sourceCases[1], ...copied, _id: expect.any(String) },
    ]);
    expect(copies[0]._id).not.toBe(sourceCases[0]._id);
    expect(copies[1]._id).not.toBe(sourceCases[1]._id);
    expect(copies[0]._id < copies[1]._id).toBe(true);
  });

  it("inserts nothing for a source without Test Cases", async () => {
    await cloneProject(OWNER, "source-1", { title: "Fresh title" });

    expect(doubles.testCases.insertMany).not.toHaveBeenCalled();
  });

  it("copies nothing when the clone cannot be stored", async () => {
    doubles.testCasesCursor.toArray.mockResolvedValue(sourceCases);
    doubles.projects.insertOne.mockRejectedValue(new Error("down"));

    const cloning = cloneProject(OWNER, "source-1", { title: "Fresh title" });

    await expect(cloning).rejects.toThrow("down");
    expect(doubles.testCases.insertMany).not.toHaveBeenCalled();
  });

  it("takes the clone back when its Test Cases cannot be copied", async () => {
    doubles.testCasesCursor.toArray.mockResolvedValue(sourceCases);
    doubles.testCases.insertMany.mockRejectedValue(new Error("down"));

    const cloning = cloneProject(OWNER, "source-1", { title: "Fresh title" });

    await expect(cloning).rejects.toThrow("down");
    const { _id } = inserted();
    expect(doubles.testCases.deleteMany).toHaveBeenCalledExactlyOnceWith({
      project: _id,
    });
    expect(doubles.projects.deleteOne).toHaveBeenCalledExactlyOnceWith({ _id });
  });
});
