import { httpDoubles, resetHttpDoubles } from "../../helpers/http-boundaries";
import { NotFoundError } from "types/errors";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it } from "vitest";

// The access policy (packages/access) on stored documents: a Project owned by
// owner-user in "team-a" (members: owner-user, member-user), a Launch of it
// started by launcher-user, and Deploys under owner-user's prefix and without
// one. stranger-user is in no Team.
const USERS = {
  admin: new User({ _id: "admin-user", roles: [UserRole.admin] }),
  owner: new User({ _id: "owner-user" }),
  member: new User({ _id: "member-user" }),
  launcher: new User({ _id: "launcher-user" }),
  stranger: new User({ _id: "stranger-user" }),
};
const TEAM_MEMBERS = ["owner-user", "member-user"];
const PROJECT = {
  _id: "project-1",
  createdBy: { _id: "owner-user" },
  team: { _id: "team-a" },
};
const LAUNCH = {
  _id: "launch-1",
  launchedBy: { _id: "launcher-user" },
  project: { _id: "project-1", createdBy: { _id: "owner-user" } },
};

let access: typeof import("packages/access");

beforeEach(async () => {
  resetHttpDoubles();
  httpDoubles.projects.findOne.mockImplementation(async ({ _id }) =>
    _id === PROJECT._id ? structuredClone(PROJECT) : null
  );
  httpDoubles.teams.findOne.mockImplementation(async ({ _id, members }) =>
    _id === "team-a" && TEAM_MEMBERS.includes(members) ? { _id } : null
  );
  httpDoubles.launches.findOne.mockImplementation(async ({ _id }) =>
    _id === LAUNCH._id ? structuredClone(LAUNCH) : null
  );
  httpDoubles.redis.get.mockImplementation(async (key) =>
    ["deploy:owner-user:summarizer", "deploy:summarizer"].includes(key)
      ? JSON.stringify({ slug: "summarizer" })
      : null
  );
  access = await import("packages/access");
});

async function outcome(load: () => Promise<unknown>) {
  try {
    await load();
    return "allowed";
  } catch (e) {
    if (e instanceof NotFoundError) {
      return "missing";
    }
    throw e;
  }
}

describe("Project access", () => {
  it.each([
    { user: "admin", intent: "view", expected: "allowed" },
    { user: "admin", intent: "edit", expected: "allowed" },
    { user: "admin", intent: "launch", expected: "allowed" },
    { user: "admin", intent: "deploy", expected: "allowed" },
    { user: "admin", intent: "transfer", expected: "allowed" },
    { user: "admin", intent: "remove", expected: "allowed" },
    { user: "owner", intent: "view", expected: "allowed" },
    { user: "owner", intent: "edit", expected: "allowed" },
    { user: "owner", intent: "launch", expected: "allowed" },
    { user: "owner", intent: "deploy", expected: "allowed" },
    { user: "owner", intent: "transfer", expected: "allowed" },
    { user: "owner", intent: "remove", expected: "allowed" },
    { user: "member", intent: "view", expected: "allowed" },
    { user: "member", intent: "edit", expected: "allowed" },
    { user: "member", intent: "launch", expected: "allowed" },
    { user: "member", intent: "deploy", expected: "allowed" },
    { user: "member", intent: "transfer", expected: "missing" },
    { user: "member", intent: "remove", expected: "missing" },
    { user: "stranger", intent: "view", expected: "missing" },
    { user: "stranger", intent: "edit", expected: "missing" },
    { user: "stranger", intent: "launch", expected: "missing" },
    { user: "stranger", intent: "deploy", expected: "missing" },
    { user: "stranger", intent: "transfer", expected: "missing" },
    { user: "stranger", intent: "remove", expected: "missing" },
  ] as const)(
    "$user may $intent: $expected",
    async ({ user, intent, expected }) => {
      const result = await outcome(() =>
        access.loadProject(USERS[user], "project-1", intent)
      );

      expect(result).toBe(expected);
    }
  );

  it.each(["admin", "owner"] as const)(
    "a missing Project is missing to the %s",
    async (user) => {
      const result = await outcome(() =>
        access.loadProject(USERS[user], "missing", "view")
      );

      expect(result).toBe("missing");
    }
  );

  it("loads the access fields with the requested ones", async () => {
    await access.loadProject(USERS.owner, "project-1", "edit", { title: 1 });

    expect(httpDoubles.projects.findOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-1" },
      { projection: { title: 1, createdBy: 1, team: 1, lock: 1 } }
    );
  });

  it("refuses an anonymous user as not logged in", async () => {
    const result = access.loadProject(undefined, "project-1", "view");

    await expect(result).rejects.toThrow("You aren't logged");
  });
});

describe("Launch access", () => {
  it.each([
    { user: "admin", intent: "view", expected: "allowed" },
    { user: "admin", intent: "edit", expected: "allowed" },
    { user: "admin", intent: "remove", expected: "allowed" },
    { user: "launcher", intent: "view", expected: "allowed" },
    { user: "launcher", intent: "edit", expected: "allowed" },
    { user: "launcher", intent: "remove", expected: "allowed" },
    { user: "owner", intent: "view", expected: "allowed" },
    { user: "owner", intent: "edit", expected: "allowed" },
    { user: "owner", intent: "remove", expected: "allowed" },
    { user: "member", intent: "view", expected: "allowed" },
    { user: "member", intent: "edit", expected: "allowed" },
    { user: "member", intent: "remove", expected: "allowed" },
    { user: "stranger", intent: "view", expected: "missing" },
    { user: "stranger", intent: "edit", expected: "missing" },
    { user: "stranger", intent: "remove", expected: "missing" },
  ] as const)(
    "$user may $intent: $expected",
    async ({ user, intent, expected }) => {
      const result = await outcome(() =>
        access.loadLaunch(USERS[user], "launch-1", intent)
      );

      expect(result).toBe(expected);
    }
  );

  it.each([
    { user: "owner", expected: "allowed" },
    { user: "member", expected: "missing" },
    { user: "launcher", expected: "allowed" },
    { user: "stranger", expected: "missing" },
  ] as const)(
    "a Launch of a deleted Project: $user $expected",
    async ({ user, expected }) => {
      httpDoubles.projects.findOne.mockResolvedValue(null);

      const result = await outcome(() =>
        access.loadLaunch(USERS[user], "launch-1", "view")
      );

      expect(result).toBe(expected);
    }
  );

  it.each([
    { user: "admin", filter: {} },
    {
      user: "member",
      filter: {
        $or: [
          { "launchedBy._id": "member-user" },
          { "project.createdBy._id": "member-user" },
          { "project._id": { $in: ["project-1"] } },
        ],
      },
    },
  ] as const)(
    "lists launches for $user by the same rule",
    async ({ user, filter }) => {
      httpDoubles.projectsCursor.toArray.mockResolvedValue([
        { _id: "project-1" },
      ]);

      const result = await access.visibleLaunches(USERS[user]);

      expect(result).toEqual(filter);
    }
  );
});

describe("Deploy access", () => {
  it.each([
    {
      user: "admin",
      prefix: "owner-user",
      intent: "remove",
      expected: "allowed",
    },
    {
      user: "owner",
      prefix: "owner-user",
      intent: "remove",
      expected: "allowed",
    },
    {
      user: "stranger",
      prefix: "owner-user",
      intent: "remove",
      expected: "missing",
    },
    { user: "admin", prefix: undefined, intent: "remove", expected: "allowed" },
    { user: "owner", prefix: undefined, intent: "remove", expected: "missing" },
    {
      user: "stranger",
      prefix: "owner-user",
      intent: "view",
      expected: "allowed",
    },
    {
      user: "stranger",
      prefix: "owner-user",
      intent: "launch",
      expected: "allowed",
    },
    {
      user: "stranger",
      prefix: undefined,
      intent: "view",
      expected: "allowed",
    },
    {
      user: "stranger",
      prefix: undefined,
      intent: "launch",
      expected: "allowed",
    },
  ] as const)(
    "$user may $intent the Deploy under $prefix: $expected",
    async ({ user, prefix, intent, expected }) => {
      const result = await outcome(() =>
        access.checkDeploy(USERS[user], { prefix, slug: "summarizer" }, intent)
      );

      expect(result).toBe(expected);
    }
  );

  it("loads a live Deploy for a stranger", async () => {
    const deploy = await access.loadDeploy(
      USERS.stranger,
      { prefix: "owner-user", slug: "summarizer" },
      "launch"
    );

    expect(deploy.slug).toBe("summarizer");
  });

  it.each(["view", "launch"] as const)(
    "a missing Deploy is missing to %s",
    async (intent) => {
      const result = await outcome(() =>
        access.loadDeploy(
          USERS.admin,
          { prefix: "owner-user", slug: "missing" },
          intent
        )
      );

      expect(result).toBe("missing");
    }
  );

  it.each([
    { user: "admin", prefix: null, owns: true },
    { user: "admin", prefix: "owner-user", owns: true },
    { user: "owner", prefix: "owner-user", owns: true },
    { user: "owner", prefix: null, owns: false },
    { user: "owner", prefix: "stranger-user", owns: false },
  ] as const)("$user owns prefix $prefix: $owns", ({ user, prefix, owns }) => {
    const result = access.ownsPrefix(USERS[user], prefix);

    expect(result).toBe(owns);
  });

  it.each([
    { prefix: "jane", owns: true },
    { prefix: "a1b2c3d4e5", owns: false },
    { prefix: null, owns: false },
  ])(
    "a migrated user with prefix jane owns prefix $prefix: $owns",
    ({ prefix, owns }) => {
      const migrated = new User({ _id: "a1b2c3d4e5", prefix: "jane" });

      const result = access.ownsPrefix(migrated, prefix);

      expect(result).toBe(owns);
    }
  );

  it.each([
    { prefix: "a1b2c3d4e5", owns: true },
    { prefix: "jane", owns: false },
  ])("a new user owns prefix $prefix: $owns", ({ prefix, owns }) => {
    const created = new User({ _id: "a1b2c3d4e5", prefix: "a1b2c3d4e5" });

    const result = access.ownsPrefix(created, prefix);

    expect(result).toBe(owns);
  });

  it.each([
    {
      name: "a migrated user",
      user: new User({ _id: "a1b2c3d4e5", prefix: "jane" }),
      filter: { prefix: { $in: ["jane"] } },
    },
    {
      name: "a migrated admin",
      user: new User({
        _id: "a1b2c3d4e5",
        prefix: "jane",
        roles: [UserRole.admin],
      }),
      filter: { prefix: { $in: ["jane", null] } },
    },
    {
      name: "a user without a prefix",
      user: new User({ _id: "owner-user" }),
      filter: { prefix: { $in: ["owner-user"] } },
    },
  ])("picks the Deploys of $name by their prefix", ({ user, filter }) => {
    const result = access.ownDeploys(user);

    expect(result).toEqual(filter);
  });
});
