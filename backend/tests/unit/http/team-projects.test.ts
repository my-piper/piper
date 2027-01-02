import { history, httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import {
  HTTP_TEST_TIME,
  httpUserFixture,
  userToken,
} from "../../fixtures/http";
import { pipelineFixture } from "../../fixtures/pipeline";
import { beforeEach, describe, expect, it } from "vitest";

// Projects shared with a Team (ADR 0012). "team-a" has the project's owner and
// member-user as members and viewer-user as viewer (ADR 0030); outsider-user
// is only in "team-b"; other-user is in no Team.
type TeamDocument = {
  _id: string;
  name: string;
  members: string[];
  viewers: string[];
};
type TeamQuery = {
  _id?: string | { $in: string[] };
  members?: string;
  viewers?: string;
  $or?: TeamQuery[];
};

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;
let teams: Map<string, TeamDocument>;

beforeEach(async () => {
  scenario = httpScenario();
  deployStore.clear();
  scenario.users.set("member-user", httpUserFixture("member-user"));
  scenario.users.set("outsider-user", httpUserFixture("outsider-user"));
  scenario.users.set("viewer-user", httpUserFixture("viewer-user"));
  Object.assign(scenario.project, { team: { _id: "team-a" } });
  teams = new Map([
    [
      "team-a",
      {
        _id: "team-a",
        name: "Alpha",
        members: ["owner-user", "member-user"],
        viewers: ["viewer-user"],
      },
    ],
    [
      "team-b",
      { _id: "team-b", name: "Beta", members: ["outsider-user"], viewers: [] },
    ],
  ]);
  storedTeams();
  context = await createHttpApp([
    () => import("api/projects/list"),
    () => import("api/projects/tags/list-available-tags"),
    () => import("api/projects/groups/list-groups"),
    () => import("api/projects/groups/list-group-counts"),
    () => import("api/projects/groups/rename-group"),
    () => import("api/projects/stats/list-projects-stats"),
    () => import("api/projects/get-project"),
    () => import("api/projects/add-project"),
    () => import("api/projects/update-project-settings"),
    () => import("api/projects/delete-project"),
    () => import("api/projects/patch-project"),
    () => import("api/projects/deploy-project"),
    () => import("api/projects/deploys/list"),
    () => import("api/projects/launch-project"),
    () => import("api/launches/get-launch"),
    () => import("api/launches/list"),
    () => import("api/launches/interrupt-launch"),
    () => import("api/launches/delete-launch"),
  ]);
});

// Answers Team queries by ID, member and viewer from `teams`, as MongoDB
// would.
function storedTeams() {
  function matches(team: TeamDocument, query: TeamQuery): boolean {
    const { _id, members, viewers, $or } = query;
    if (typeof _id === "string" && team._id !== _id) return false;
    if (typeof _id === "object" && !_id.$in.includes(team._id)) return false;
    if ($or && !$or.some((branch) => matches(team, branch))) return false;
    if (viewers !== undefined && !team.viewers.includes(viewers)) return false;
    return members === undefined || team.members.includes(members);
  }

  httpDoubles.teams.findOne.mockImplementation(
    async (query) =>
      [...teams.values()].find((team) => matches(team, query)) ?? null
  );
  httpDoubles.teams.find.mockImplementation((query) => ({
    toArray: async () =>
      [...teams.values()].filter((team) => matches(team, query)),
  }));
}

// The projects list and what is counted from it leave Archived Projects out.
function listed(user: string, teamIds: string[]) {
  return { archive: null, ...accessible(user, teamIds) };
}

function accessible(user: string, teamIds: string[]) {
  return {
    $or: [{ "createdBy._id": user }, { "team._id": { $in: teamIds } }],
  };
}

describe("project lists of Team members", () => {
  it("lists the user's own projects and those of their Teams", async () => {
    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual(
      listed("member-user", ["team-a"])
    );
  });

  it("covers an admin's Teams, not every project", async () => {
    teams.get("team-b").members.push("admin-user");

    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual(
      listed("admin-user", ["team-b"])
    );
  });

  it.each([
    {
      path: "/api/projects/groups",
      expected: accessible,
      filter: () => httpDoubles.projects.distinct.mock.calls[0][1],
    },
    {
      path: "/api/projects/tags/available",
      expected: listed,
      filter: () => httpDoubles.projects.distinct.mock.calls[0][1],
    },
    {
      path: "/api/projects/groups/counts",
      expected: listed,
      filter: () => {
        const { group: _group, ...rest } =
          httpDoubles.projects.aggregate.mock.calls[0][0][0].$match;
        return rest;
      },
    },
    {
      path: "/api/projects/stats?projects=project-http",
      expected: accessible,
      filter: () => {
        const { _id: _ids, ...rest } =
          httpDoubles.projects.find.mock.calls[0][0];
        return rest;
      },
    },
  ])(
    "$path covers the user's Team projects",
    async ({ path, filter, expected }) => {
      const response = await context.request
        .get(path)
        .set("user-token", userToken("member-user"));

      expect(response.status).toBe(200);
      expect(filter()).toEqual(expected("member-user", ["team-a"]));
    }
  );

  it("leaves other users' projects out of the lists", async () => {
    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual(
      listed("other-user", [])
    );
  });

  it("renames a folder on the user's Team projects too", async () => {
    const response = await context.request
      .post("/api/projects/groups/rename")
      .set("user-token", userToken("member-user"))
      .send({ from: "Marketing", to: "Sales" });

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0].$or).toEqual(
      accessible("member-user", ["team-a"]).$or
    );
  });

  it("lists the projects of the Teams a viewer views", async () => {
    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken("viewer-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual(
      listed("viewer-user", ["team-a"])
    );
  });

  it("renames a folder only on the projects a viewer may edit", async () => {
    const response = await context.request
      .post("/api/projects/groups/rename")
      .set("user-token", userToken("viewer-user"))
      .send({ from: "Marketing", to: "Sales" });

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0].$or).toEqual(
      accessible("viewer-user", []).$or
    );
  });

  it.each([
    { kind: "one Team's", team: "team-a", match: { "team._id": "team-a" } },
    { kind: "personal", team: "personal", match: { "team._id": null } },
  ])("filters the list to $kind projects", async ({ team, match }) => {
    const response = await context.request
      .get("/api/projects")
      .query({ team })
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find.mock.calls[0][0]).toEqual({
      ...match,
      ...listed("member-user", ["team-a"]),
    });
  });

  it("names each project's Team and drops a Team that no longer exists", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "shared", team: { _id: "team-a" } },
      { _id: "dangling", team: { _id: "deleted-team" } },
      { _id: "personal" },
    ]);

    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(
      response.body.map(({ _id, team }: { _id: string; team?: object }) => ({
        _id,
        team,
      }))
    ).toEqual([
      { _id: "shared", team: { _id: "team-a", name: "Alpha" } },
      { _id: "dangling", team: undefined },
      { _id: "personal", team: undefined },
    ]);
    expect(httpDoubles.projects.find.mock.calls[0][1].projection).toMatchObject(
      { team: 1 }
    );
  });
});

describe("what a user may do with a project (access)", () => {
  const FULL = {
    edit: true,
    editTests: true,
    editSla: true,
    launch: true,
    draft: true,
    deploy: true,
    undeploy: true,
    transfer: false,
    remove: false,
    archive: true,
    locked: false,
  };
  const NONE = {
    edit: false,
    editTests: false,
    editSla: false,
    launch: false,
    draft: false,
    deploy: false,
    undeploy: false,
    transfer: false,
    remove: false,
    archive: false,
    locked: false,
  };

  it.each([
    {
      kind: "the owner",
      user: "owner-user",
      access: { ...FULL, transfer: true, remove: true },
    },
    { kind: "a Team member", user: "member-user", access: FULL },
    { kind: "a Team viewer", user: "viewer-user", access: NONE },
    {
      kind: "an admin",
      user: "admin-user",
      access: { ...FULL, transfer: true, remove: true },
    },
  ])("tells $kind on the project", async ({ user, access }) => {
    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken(user));

    expect(response.status).toBe(200);
    expect(response.body.access).toEqual(access);
  });

  it("leaves deploying, deleting, archiving and the tests of a locked project to admins", async () => {
    Object.assign(scenario.project, {
      lock: { createdBy: { _id: "admin-user" }, createdAt: new Date() },
    });

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(response.body.access).toEqual({
      ...FULL,
      editTests: false,
      editSla: false,
      deploy: false,
      transfer: true,
      archive: false,
      locked: true,
    });
  });

  it("keeps drafts and deleting old versions for a member of a locked project", async () => {
    Object.assign(scenario.project, {
      lock: { createdBy: { _id: "admin-user" }, createdAt: new Date() },
    });

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("member-user"));

    expect(response.body.access).toEqual({
      ...FULL,
      editTests: false,
      editSla: false,
      deploy: false,
      archive: false,
      locked: true,
    });
  });

  it("leaves an admin everything on a locked project", async () => {
    Object.assign(scenario.project, {
      lock: { createdBy: { _id: "admin-user" }, createdAt: new Date() },
    });

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("admin-user"));

    expect(response.body.access).toEqual({
      ...FULL,
      transfer: true,
      remove: true,
    });
  });

  it("tells it on each project of the list", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "own", createdBy: { _id: "viewer-user" } },
      { _id: "viewed", team: { _id: "team-a" } },
    ]);

    const response = await context.request
      .get("/api/projects")
      .set("user-token", userToken("viewer-user"));

    expect(response.status).toBe(200);
    expect(
      response.body.map(({ _id, access }: { _id: string; access: object }) => ({
        _id,
        access,
      }))
    ).toEqual([
      { _id: "own", access: { ...FULL, transfer: true, remove: true } },
      { _id: "viewed", access: NONE },
    ]);
  });
});

describe("opening a Team project", () => {
  it.each([
    { kind: "the owner", user: "owner-user", status: 200 },
    { kind: "a Team member", user: "member-user", status: 200 },
    { kind: "a Team viewer", user: "viewer-user", status: 200 },
    { kind: "an admin outside the Team", user: "admin-user", status: 200 },
    { kind: "a member of another Team", user: "outsider-user", status: 404 },
    { kind: "a user in no Team", user: "other-user", status: 404 },
  ])("answers $status to $kind", async ({ user, status }) => {
    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken(user));

    expect(response.status).toBe(status);
  });

  it("names the project's Team", async () => {
    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(response.body.team).toEqual({ _id: "team-a", name: "Alpha" });
  });

  it("hides the project from a member removed from the Team", async () => {
    teams.get("team-a").members = ["owner-user"];

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(404);
  });

  it("treats a deleted Team as none: members lose access, the owner keeps it", async () => {
    teams.delete("team-a");

    const member = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("member-user"));
    const owner = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(member.status).toBe(404);
    expect(owner.status).toBe(200);
    expect(owner.body).not.toHaveProperty("team");
  });
});

describe("working on a Team project", () => {
  const ROUTES = [
    {
      route: "PATCH /api/projects/:_id/patch/:revision",
      send: () =>
        context.request
          .patch("/api/projects/project-http/patch/revision-1")
          .send({}),
    },
    {
      route: "POST /api/projects/:_id/settings",
      send: () =>
        context.request
          .post("/api/projects/project-http/settings")
          .send({ group: "Marketing" }),
    },
    {
      route: "GET /api/projects/:project/deploys",
      send: () => context.request.get("/api/projects/project-http/deploys"),
    },
    {
      route: "POST /api/projects/:_id/deploy",
      send: (user: string) =>
        context.request.post("/api/projects/project-http/deploy").send({
          prefix: user,
          slug: "team-deploy",
          whatIsChanged: "First version of the API",
        }),
    },
  ];

  beforeEach(() => {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
  });

  it.each(ROUTES)("lets a Team member use $route", async ({ send }) => {
    const response = await send("member-user").set(
      "user-token",
      userToken("member-user")
    );

    expect(response.status).toBeLessThan(300);
  });

  it.each(ROUTES)("hides $route from a non-member", async ({ send }) => {
    const response = await send("other-user").set(
      "user-token",
      userToken("other-user")
    );

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
    expect(deployStore.stored.size).toBe(0);
  });

  it.each(ROUTES.filter(({ route }) => !route.startsWith("GET")))(
    "refuses $route to a Team viewer",
    async ({ send }) => {
      const response = await send("viewer-user").set(
        "user-token",
        userToken("viewer-user")
      );

      expect(response.status).toBe(403);
      expect(response.text).toBe("You can only view this project");
      expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
      expect(deployStore.stored.size).toBe(0);
    }
  );

  it("lets a Team viewer list the project's Deploys", async () => {
    const response = await context.request
      .get("/api/projects/project-http/deploys")
      .set("user-token", userToken("viewer-user"));

    expect(response.status).toBe(200);
  });

  it("refuses launching the project to a Team viewer", async () => {
    const response = await context.request
      .post("/api/projects/project-http/launch")
      .set("user-token", userToken("viewer-user"))
      .send({});

    expect(response.status).toBe(403);
  });

  it("keeps editing a node script admin-only for Team members", async () => {
    const { pipeline } = scenario.project;
    const { diff } = await import("jsondiffpatch/with-text-diffs");

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken("member-user"))
      .send({ pipeline: diff(pipeline, { ...pipeline, script: "x" }) });

    expect(response.status).toBe(400);
    expect(response.text).toBe("You can't edit pipeline script");
  });
});

describe("owner-only changes", () => {
  it("hides deleting a Team project from a viewer", async () => {
    const response = await context.request
      .delete("/api/projects/project-http")
      .set("user-token", userToken("viewer-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.deleteOne).not.toHaveBeenCalled();
  });

  it("hides deleting a Team project from a member", async () => {
    const response = await context.request
      .delete("/api/projects/project-http")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.deleteOne).not.toHaveBeenCalled();
  });

  it.each([{ team: null }, { team: { _id: "team-b" } }])(
    "hides changing the Team to %j from a member",
    async (body) => {
      const response = await context.request
        .post("/api/projects/project-http/settings")
        .set("user-token", userToken("member-user"))
        .send(body);

      expect(response.status).toBe(404);
      expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
    }
  );

  it("lets a member save the settings with the Team unchanged", async () => {
    const response = await context.request
      .post("/api/projects/project-http/settings")
      .set("user-token", userToken("member-user"))
      .send({ group: "Marketing", team: { _id: "team-a" } });

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.updateOne.mock.calls[0][1]).toEqual({
      $set: {
        group: "Marketing",
        updatedAt: HTTP_TEST_TIME,
        updatedBy: { _id: "member-user" },
      },
    });
  });

  it("lets a member change the folder and keeps the Team", async () => {
    const response = await context.request
      .post("/api/projects/project-http/settings")
      .set("user-token", userToken("member-user"))
      .send({ group: "Marketing" });

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-http" },
      {
        $set: {
          group: "Marketing",
          updatedAt: HTTP_TEST_TIME,
          updatedBy: { _id: "member-user" },
        },
      }
    );
  });
});

describe("assigning a Team", () => {
  it("lets the owner share a project with one of their Teams", async () => {
    Object.assign(scenario.project, { team: undefined });

    const response = await context.request
      .post("/api/projects/project-http/settings")
      .set("user-token", userToken("owner-user"))
      .send({ team: { _id: "team-a", name: "ignored" } });

    expect(response.status).toBe(200);
    expect(response.body.team).toEqual({ _id: "team-a", name: "Alpha" });
    expect(httpDoubles.projects.updateOne.mock.calls[0][1]).toEqual({
      $set: expect.objectContaining({ team: { _id: "team-a" } }),
    });
  });

  it("makes a project personal again on null", async () => {
    const response = await context.request
      .post("/api/projects/project-http/settings")
      .set("user-token", userToken("owner-user"))
      .send({ team: null });

    expect(response.status).toBe(200);
    expect(response.body.team).toBeNull();
    const [, update] = httpDoubles.projects.updateOne.mock.calls[0];
    expect(update.$unset).toEqual({ team: "" });
    expect(update.$set).not.toHaveProperty("team");
  });

  it("lets an admin pick a Team they are not in", async () => {
    const response = await context.request
      .post("/api/projects/project-http/settings")
      .set("user-token", userToken("admin-user"))
      .send({ team: { _id: "team-b" } });

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.updateOne.mock.calls[0][1].$set.team).toEqual({
      _id: "team-b",
    });
  });

  it.each([
    {
      team: { _id: "team-b" },
      message: "You aren't a member of this team",
    },
    { team: { _id: "missing" }, message: "Unknown team" },
    { team: {}, message: "Team must be an object with a team ID" },
    { team: "team-a", message: "Team must be an object with a team ID" },
  ])("refuses the Team $team", async ({ team, message }) => {
    const response = await context.request
      .post("/api/projects/project-http/settings")
      .set("user-token", userToken("owner-user"))
      .send({ team });

    expect(response.status).toBe(400);
    expect(response.text).toBe(message);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("creates a project shared with one of the creator's Teams", async () => {
    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken("member-user"))
      .send({
        title: "Team project",
        pipeline: pipelineFixture(),
        team: { _id: "team-a" },
      });

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.insertOne.mock.calls[0][0].team).toEqual({
      _id: "team-a",
    });
  });

  it("refuses to create a project in a Team the creator only views", async () => {
    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken("viewer-user"))
      .send({
        title: "Team project",
        pipeline: pipelineFixture(),
        team: { _id: "team-a" },
      });

    expect(response.status).toBe(400);
    expect(response.text).toBe("You aren't a member of this team");
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it("refuses to create a project in a Team the creator is not in", async () => {
    const response = await context.request
      .post("/api/projects")
      .set("user-token", userToken("other-user"))
      .send({
        title: "Team project",
        pipeline: pipelineFixture(),
        team: { _id: "team-a" },
      });

    expect(response.status).toBe(400);
    expect(response.text).toBe("You aren't a member of this team");
    expect(httpDoubles.projects.insertOne).not.toHaveBeenCalled();
  });

  it("ignores a Team sent with a patch", async () => {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken("member-user"))
      .send({ team: { _id: "team-b" } });

    expect(response.status).toBe(200);
    expect(
      httpDoubles.projects.updateOne.mock.calls[0][1].$set
    ).not.toHaveProperty("team");
  });
});

describe("saving from a stale revision", () => {
  it("writes only over the revision that was read", async () => {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken("member-user"))
      .send({});

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.updateOne.mock.calls[0][0]).toEqual({
      _id: "project-http",
      revision: "revision-1",
    });
  });

  it("refuses the second of two saves from the same revision", async () => {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 0 });
    httpDoubles.projects.findOne
      .mockResolvedValueOnce(structuredClone(scenario.project))
      .mockResolvedValueOnce({ _id: "project-http", revision: "revision-2" });

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken("member-user"))
      .send({});

    expect(response.status).toBe(400);
    expect(response.text).toBe(
      "Version on sever is more fresh version revision-2"
    );
  });

  it("answers 404 when the project was deleted meanwhile", async () => {
    httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 0 });
    httpDoubles.projects.findOne
      .mockResolvedValueOnce(structuredClone(scenario.project))
      .mockResolvedValueOnce(null);

    const response = await context.request
      .patch("/api/projects/project-http/patch/revision-1")
      .set("user-token", userToken("member-user"))
      .send({});

    expect(response.status).toBe(404);
  });
});

// Launches member-user started, of a deleted Project they owned, of a Project
// they may open, and of neither, in place of the others
function seedListed() {
  const launch = (_id: string, launchedBy: string, project: object) => ({
    _id,
    launchedAt: HTTP_TEST_TIME,
    launchedBy: { _id: launchedBy },
    project,
  });
  const other = { _id: "other-user" };
  history.clear();
  history.seed(
    launch("launch-started", "member-user", { _id: "gone", createdBy: other }),
    launch("launch-owned", "other-user", {
      _id: "deleted",
      createdBy: { _id: "member-user" },
    }),
    launch("launch-opened", "other-user", {
      _id: "project-http",
      createdBy: { _id: "owner-user" },
    }),
    launch("launch-hidden", "other-user", { _id: "private", createdBy: other })
  );
}

describe("launches of Team projects", () => {
  beforeEach(() => {
    history.seed({
      _id: "launch-team",
      launchedBy: { _id: "member-user" },
      project: { _id: "project-http", createdBy: { _id: "owner-user" } },
    });
  });

  it.each([
    { kind: "the launcher", user: "member-user", status: 200 },
    { kind: "the project owner", user: "owner-user", status: 200 },
    { kind: "an admin", user: "admin-user", status: 200 },
    { kind: "a user without project access", user: "other-user", status: 404 },
  ])("answers $status to $kind", async ({ user, status }) => {
    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken(user));

    expect(response.status).toBe(status);
  });

  it("names the project's current Team on the launch", async () => {
    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(response.body.project.team).toEqual({
      _id: "team-a",
      name: "Alpha",
    });
  });

  it.each([
    { kind: "an admin outside the Team", user: "admin-user" },
    { kind: "the project owner", user: "owner-user" },
  ])("names the Team to $kind", async ({ user }) => {
    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken(user));

    expect(response.status).toBe(200);
    expect(response.body.project.team).toEqual({
      _id: "team-a",
      name: "Alpha",
    });
  });

  it("carries the project's current SLA, not the launch's copy (#1180)", async () => {
    Object.assign(scenario.project, { slaSeconds: 120 });

    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(response.body.project.slaSeconds).toBe(120);
  });

  it("names no Team to a launcher who can no longer open the project", async () => {
    teams.get("team-a").members = ["owner-user"];

    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(response.body.project).not.toHaveProperty("team");
  });

  it.each([
    { kind: "a personal project", team: undefined },
    { kind: "a deleted Team", team: { _id: "deleted-team" } },
  ])("names no Team on a launch of $kind", async ({ team }) => {
    Object.assign(scenario.project, { team });
    history.seed({
      _id: "launch-team",
      launchedBy: { _id: "owner-user" },
      project: {
        _id: "project-http",
        createdBy: { _id: "owner-user" },
        team: { _id: "team-b", name: "Copied" },
      },
    });

    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(response.body.project).not.toHaveProperty("team");
  });

  it("shows a launch to a Team viewer", async () => {
    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("viewer-user"));

    expect(response.status).toBe(200);
  });

  it.each([
    {
      action: "interrupting",
      send: () => context.request.post("/api/launches/launch-team/interrupt"),
    },
    {
      action: "deleting",
      send: () => context.request.delete("/api/launches/launch-team"),
    },
  ])("refuses $action a launch to a Team viewer", async ({ send }) => {
    const response = await send().set("user-token", userToken("viewer-user"));

    expect(response.status).toBe(403);
    expect(response.text).toBe("You can only view this launch");
    expect(history.stored()).toMatchObject([{ _id: "launch-team" }]);
  });

  it("lets a Team member delete another member's launch", async () => {
    history.seed({
      _id: "launch-team",
      launchedBy: { _id: "owner-user" },
      project: { _id: "project-http", createdBy: { _id: "owner-user" } },
    });

    const response = await context.request
      .delete("/api/launches/launch-team")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(204);
    expect(history.stored()).toEqual([]);
  });

  it("shows another member's launch to a Team member", async () => {
    history.seed({
      _id: "launch-team",
      launchedBy: { _id: "owner-user" },
      project: { _id: "project-http", createdBy: { _id: "owner-user" } },
    });

    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
  });

  it("keeps showing a removed member the launches they started", async () => {
    teams.get("team-a").members = ["owner-user"];

    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
  });

  it("follows the project's current owner and Team, not the launch's copy", async () => {
    history.seed({
      _id: "launch-team",
      launchedBy: { _id: "member-user" },
      project: { _id: "project-http", createdBy: { _id: "other-user" } },
    });

    const response = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
  });

  it("shows a launch of a deleted project to its launcher and former owner only", async () => {
    httpDoubles.projects.findOne.mockResolvedValue(null);

    const owner = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("owner-user"));
    const launcher = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("member-user"));
    const other = await context.request
      .get("/api/launches/launch-team")
      .set("user-token", userToken("other-user"));

    expect(owner.status).toBe(200);
    expect(launcher.status).toBe(200);
    expect(other.status).toBe(404);
  });

  it("lists a user's own launches and those of the projects they may open", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-http" },
    ]);
    seedListed();

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.projects.find).toHaveBeenCalledExactlyOnceWith(
      accessible("member-user", ["team-a"]),
      { projection: { _id: 1 } }
    );
    expect(response.body.map(({ _id }) => _id)).toEqual([
      "launch-started",
      "launch-owned",
      "launch-opened",
    ]);
  });

  it("lists every launch to admins", async () => {
    seedListed();

    const response = await context.request
      .get("/api/launches")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body.map(({ _id }) => _id)).toEqual([
      "launch-started",
      "launch-owned",
      "launch-opened",
      "launch-hidden",
    ]);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
  });
});
