import { httpDoubles, resetHttpDoubles } from "../../helpers/http-boundaries";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { ForbiddenError, NotFoundError } from "types/errors";
import { User, UserRole } from "models/user";
import { beforeEach, describe, expect, it } from "vitest";

// The access policy (packages/access) on stored documents: a Project owned by
// owner-user in "team-a" (members: owner-user, member-user), a Launch of it
// started by launcher-user, and Deploys under owner-user's prefix and without
// one. viewer-user views "team-a" (ADR 0030); stranger-user is in no Team.
const USERS = {
  admin: new User({ _id: "admin-user", roles: [UserRole.admin] }),
  owner: new User({ _id: "owner-user" }),
  member: new User({ _id: "member-user" }),
  viewer: new User({ _id: "viewer-user" }),
  launcher: new User({ _id: "launcher-user" }),
  deployer: new User({ _id: "deployer-user" }),
  stranger: new User({ _id: "stranger-user" }),
};
const TEAM_MEMBERS = ["owner-user", "member-user"];
const TEAM_VIEWERS = ["viewer-user"];
const PROJECT = {
  _id: "project-1",
  createdBy: { _id: "owner-user" },
  team: { _id: "team-a" },
};
// a locked Project of owner-user's Team, and the Deploys of Projects: the
// shared one, the locked one and one whose Project is gone
const LOCKED_PROJECT = {
  ...PROJECT,
  _id: "project-locked",
  lock: { createdBy: { _id: "admin-user" } },
};
const DEPLOYS = {
  "deploy:owner-user:summarizer": { slug: "summarizer", project: PROJECT },
  "deploy:owner-user:locked": { slug: "locked", project: LOCKED_PROJECT },
  "deploy:owner-user:orphan": {
    slug: "orphan",
    project: { _id: "project-gone" },
  },
  "deploy:summarizer": { slug: "summarizer" },
};
const LAUNCH = {
  _id: "launch-1",
  launchedBy: { _id: "launcher-user" },
  project: { _id: "project-1", createdBy: { _id: "owner-user" } },
};
// a Deploy's Project of deployer-user, in no Team, and the Child Launches a
// node of launch-1 started through it, two levels deep
const DEPLOY_PROJECT = {
  _id: "project-2",
  createdBy: { _id: "deployer-user" },
};
const CHILD = {
  _id: "child-1",
  parent: "launch-1",
  launchedBy: { _id: "launcher-user" },
  project: { _id: "project-2", createdBy: { _id: "deployer-user" } },
};
const GRANDCHILD = { ...CHILD, _id: "child-2", parent: "child-1" };

let access: typeof import("packages/access");

beforeEach(async () => {
  resetHttpDoubles();
  httpDoubles.projects.findOne.mockImplementation(
    async ({ _id }) =>
      structuredClone(
        {
          [PROJECT._id]: PROJECT,
          [LOCKED_PROJECT._id]: LOCKED_PROJECT,
          [DEPLOY_PROJECT._id]: DEPLOY_PROJECT,
        }[_id]
      ) ?? null
  );
  httpDoubles.teams.findOne.mockImplementation(
    async ({ _id, members, viewers }) =>
      _id === "team-a" &&
      (TEAM_MEMBERS.includes(members) || TEAM_VIEWERS.includes(viewers))
        ? { _id }
        : null
  );
  httpDoubles.launches.findOne.mockImplementation(
    async ({ _id }) =>
      structuredClone(
        {
          [LAUNCH._id]: LAUNCH,
          [CHILD._id]: CHILD,
          [GRANDCHILD._id]: GRANDCHILD,
        }[_id]
      ) ?? null
  );
  // the live copies launches read and the stored versions, whose address
  // names the Project that removal reads; no Drafts
  deployStore.clear();
  for (const [key, deploy] of Object.entries(DEPLOYS) as [
    string,
    { slug: string; project?: { _id: string } },
  ][]) {
    deployStore.live.set(key, JSON.stringify(deploy));
    seedVersion({
      prefix: key.split(":").length === 3 ? "owner-user" : null,
      slug: deploy.slug,
      project: deploy.project && { _id: deploy.project._id },
    });
  }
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
    if (e instanceof ForbiddenError) {
      return "refused";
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
    { user: "viewer", intent: "view", expected: "allowed" },
    { user: "viewer", intent: "edit", expected: "refused" },
    { user: "viewer", intent: "launch", expected: "refused" },
    { user: "viewer", intent: "draft", expected: "refused" },
    { user: "viewer", intent: "deploy", expected: "refused" },
    { user: "viewer", intent: "undeploy", expected: "refused" },
    { user: "viewer", intent: "transfer", expected: "missing" },
    { user: "viewer", intent: "remove", expected: "missing" },
    { user: "stranger", intent: "view", expected: "missing" },
    { user: "stranger", intent: "edit", expected: "missing" },
    { user: "stranger", intent: "launch", expected: "missing" },
    { user: "stranger", intent: "deploy", expected: "missing" },
    { user: "stranger", intent: "transfer", expected: "missing" },
    { user: "stranger", intent: "remove", expected: "missing" },
    { user: "admin", intent: "archive", expected: "allowed" },
    { user: "owner", intent: "archive", expected: "allowed" },
    { user: "member", intent: "archive", expected: "allowed" },
    { user: "viewer", intent: "archive", expected: "refused" },
    { user: "stranger", intent: "archive", expected: "missing" },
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
      {
        projection: {
          title: 1,
          createdBy: 1,
          team: 1,
          lock: 1,
          archive: 1,
        },
      }
    );
  });

  it("refuses an anonymous user as not logged in", async () => {
    const result = access.loadProject(undefined, "project-1", "view");

    await expect(result).rejects.toThrow("You aren't logged");
  });
});

describe("an Archived Project", () => {
  it("refuses whatever would put it live", () => {
    const check = () =>
      access.checkUnarchived({
        ...PROJECT,
        archive: { createdBy: { _id: "owner-user" } },
      });

    expect(check).toThrow(
      new ForbiddenError(
        "This project is archived: unarchive it to deploy it or publish a draft"
      )
    );
  });

  it.each([{ archive: undefined }, { archive: null }])(
    "is not one with archive $archive",
    ({ archive }) => {
      const check = () => access.checkUnarchived({ ...PROJECT, archive });

      expect(check).not.toThrow();
    }
  );
});

describe("Project access flags", () => {
  // projectsAccess tells the client what the routes allow: each flag must
  // agree with the policy the routes enforce (checkProject)
  async function enforced(
    user: User,
    project: typeof PROJECT,
    intent: Parameters<typeof access.checkProject>[2]
  ) {
    try {
      await access.checkProject(user, project, intent);
      return true;
    } catch {
      return false;
    }
  }

  it.each(
    (["admin", "owner", "member", "viewer", "stranger"] as const).flatMap(
      (user) => [
        { user, project: PROJECT },
        { user, project: LOCKED_PROJECT },
      ]
    )
  )(
    "agree with the routes for the $user on $project._id",
    async ({ user, project }) => {
      httpDoubles.teams.find.mockImplementation(({ members }) => ({
        toArray: async () =>
          TEAM_MEMBERS.includes(members) ? [{ _id: "team-a" }] : [],
      }));

      const [flags] = await access.projectsAccess(USERS[user], [project]);

      expect(flags).toEqual({
        edit: await enforced(USERS[user], project, "edit"),
        editTests: await enforced(USERS[user], project, "editTests"),
        launch: await enforced(USERS[user], project, "launch"),
        draft: await enforced(USERS[user], project, "draft"),
        deploy: await enforced(USERS[user], project, "deploy"),
        undeploy: await enforced(USERS[user], project, "undeploy"),
        transfer: await enforced(USERS[user], project, "transfer"),
        remove: await enforced(USERS[user], project, "remove"),
        archive: await enforced(USERS[user], project, "archive"),
        locked:
          project === LOCKED_PROJECT && (user === "owner" || user === "member"),
      });
    }
  );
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
    { user: "viewer", intent: "view", expected: "allowed" },
    { user: "viewer", intent: "edit", expected: "refused" },
    { user: "viewer", intent: "remove", expected: "refused" },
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
    { user: "member", launch: "child-1", intent: "view", expected: "allowed" },
    { user: "member", launch: "child-2", intent: "view", expected: "allowed" },
    { user: "member", launch: "child-1", intent: "edit", expected: "missing" },
    {
      user: "member",
      launch: "child-1",
      intent: "remove",
      expected: "missing",
    },
    {
      user: "stranger",
      launch: "child-2",
      intent: "view",
      expected: "missing",
    },
    {
      user: "deployer",
      launch: "child-1",
      intent: "edit",
      expected: "allowed",
    },
  ] as const)(
    "a Child Launch is readable through its ancestors: $user may $intent $launch: $expected",
    async ({ user, launch, intent, expected }) => {
      const result = await outcome(() =>
        access.loadLaunch(USERS[user], launch, intent)
      );

      expect(result).toBe(expected);
    }
  );

  it("follows at most three ancestors", async () => {
    const chain: Record<string, object> = Object.fromEntries(
      [1, 2, 3, 4].map((n) => [
        `deep-${n}`,
        { ...CHILD, _id: `deep-${n}`, parent: `deep-${n - 1}` },
      ])
    );
    chain["deep-0"] = { ...LAUNCH, _id: "deep-0" };
    httpDoubles.launches.findOne.mockImplementation(
      async ({ _id }) => structuredClone(chain[_id]) ?? null
    );

    const [near, far] = await Promise.all([
      outcome(() => access.loadLaunch(USERS.member, "deep-3", "view")),
      outcome(() => access.loadLaunch(USERS.member, "deep-4", "view")),
    ]);

    expect(near).toBe("allowed");
    expect(far).toBe("missing");
  });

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
    {
      user: "member",
      prefix: "owner-user",
      slug: "summarizer",
      expected: "allowed",
    },
    {
      user: "owner",
      prefix: "owner-user",
      slug: "locked",
      expected: "refused",
    },
    {
      user: "member",
      prefix: "owner-user",
      slug: "locked",
      expected: "refused",
    },
    {
      user: "stranger",
      prefix: "owner-user",
      slug: "locked",
      expected: "missing",
    },
    {
      user: "admin",
      prefix: "owner-user",
      slug: "locked",
      expected: "allowed",
    },
    {
      user: "owner",
      prefix: "owner-user",
      slug: "orphan",
      expected: "allowed",
    },
    {
      user: "member",
      prefix: "owner-user",
      slug: "orphan",
      expected: "missing",
    },
    {
      user: "stranger",
      prefix: "owner-user",
      slug: "orphan",
      expected: "missing",
    },
    {
      user: "admin",
      prefix: "owner-user",
      slug: "orphan",
      expected: "allowed",
    },
  ] as const)(
    "$user may remove $prefix/$slug of a Project that is shared, locked or gone: $expected",
    async ({ user, prefix, slug, expected }) => {
      const result = await outcome(() =>
        access.checkDeploy(USERS[user], { prefix, slug }, "remove")
      );

      expect(result).toBe(expected);
    }
  );

  it("lets a Team member remove a stored Deploy whose live copy is missing", async () => {
    deployStore.live.clear();

    const result = await outcome(() =>
      access.checkDeploy(
        USERS.member,
        { prefix: "owner-user", slug: "summarizer" },
        "remove"
      )
    );

    expect(result).toBe("allowed");
  });

  it.each([
    { user: "owner", intent: "undeploy", expected: "allowed" },
    { user: "member", intent: "undeploy", expected: "allowed" },
    { user: "stranger", intent: "undeploy", expected: "missing" },
    { user: "admin", intent: "undeploy", expected: "allowed" },
    { user: "owner", intent: "editTests", expected: "refused" },
    { user: "member", intent: "editTests", expected: "refused" },
    { user: "stranger", intent: "editTests", expected: "missing" },
    { user: "admin", intent: "editTests", expected: "allowed" },
    { user: "owner", intent: "archive", expected: "refused" },
    { user: "member", intent: "archive", expected: "refused" },
    { user: "stranger", intent: "archive", expected: "missing" },
    { user: "admin", intent: "archive", expected: "allowed" },
  ] as const)(
    "$user may $intent on a locked Project: $expected",
    async ({ user, intent, expected }) => {
      const result = await outcome(() =>
        access.loadProject(USERS[user], "project-locked", intent)
      );

      expect(result).toBe(expected);
    }
  );

  it("keeps the prefix owner of a migrated user for a Deploy whose Project is gone", async () => {
    const migrated = new User({ _id: "a1b2c3d4e5", prefix: "owner-user" });

    const result = await outcome(() =>
      access.checkDeploy(
        migrated,
        { prefix: "owner-user", slug: "orphan" },
        "remove"
      )
    );

    expect(result).toBe("allowed");
  });

  it.each([
    { user: new User({ _id: "owner-user" }), expected: "owner-user" },
    {
      user: new User({ _id: "a1b2c3d4e5", prefix: "jane" }),
      expected: "jane",
    },
  ])("$user._id's own prefix is $expected", ({ user, expected }) => {
    const result = access.ownPrefix(user);

    expect(result).toBe(expected);
  });

  it.each([
    {
      name: "a migrated user",
      user: new User({ _id: "a1b2c3d4e5", prefix: "jane" }),
      filter: { projects: ["project-1"], prefix: "jane" },
    },
    {
      name: "a user without a prefix",
      user: new User({ _id: "member-user" }),
      filter: { projects: ["project-1"], prefix: "member-user" },
    },
    {
      name: "an admin",
      user: USERS.admin,
      filter: "all",
    },
  ])(
    "picks the Deploys of $name by their Projects and prefix",
    async ({ user, filter }) => {
      httpDoubles.teamsCursor.toArray.mockResolvedValue([{ _id: "team-a" }]);
      httpDoubles.projectsCursor.toArray.mockResolvedValue([
        { _id: "project-1" },
      ]);

      const result = await access.ownDeploys(user);

      expect(result).toEqual(filter);
    }
  );

  it("looks for the Projects of the user's own and their Teams", async () => {
    httpDoubles.teamsCursor.toArray.mockResolvedValue([{ _id: "team-a" }]);

    await access.ownDeploys(USERS.member);

    expect(httpDoubles.projects.find).toHaveBeenCalledWith(
      {
        $or: [
          { "createdBy._id": "member-user" },
          { "team._id": { $in: ["team-a"] } },
        ],
      },
      { projection: { _id: 1 } }
    );
  });

  it("looks for no Project of an admin", async () => {
    await access.ownDeploys(USERS.admin);

    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
  });
});
