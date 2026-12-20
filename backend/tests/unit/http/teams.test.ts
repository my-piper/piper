import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import { MongoServerError } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([
    () => import("api/teams/list"),
    () => import("api/teams/get-team"),
    () => import("api/teams/add-team"),
    () => import("api/teams/update-team"),
    () => import("api/teams/delete-team"),
  ]);
});

function teamFixture(members = ["owner-user"]) {
  return {
    _id: "team-1",
    name: "Builders",
    members,
    createdAt: new Date("2025-06-01T00:00:00.000Z"),
    createdBy: { _id: "admin-user" },
  };
}

function knownUsers(...ids: string[]) {
  httpDoubles.usersCursor.toArray.mockResolvedValue(
    ids.map((_id) => ({ _id }))
  );
}

function duplicateName() {
  return new MongoServerError({
    message: "E11000 duplicate key error",
    code: 11000,
    keyPattern: { name: 1 },
  });
}

const adminRoutes = [
  {
    route: "POST /api/teams",
    send: () => context.request.post("/api/teams").send({ name: "Builders" }),
  },
  {
    route: "PATCH /api/teams/:_id",
    send: () =>
      context.request.patch("/api/teams/team-1").send({ name: "Renamed" }),
  },
  {
    route: "DELETE /api/teams/:_id",
    send: () => context.request.delete("/api/teams/team-1"),
  },
];

describe("admin team routes", () => {
  it.each(
    adminRoutes.flatMap((route) => [
      { ...route, caller: "anonymous", headers: () => ({}), status: 401 },
      ...["owner-user", "editor-user"].map((user) => ({
        ...route,
        caller: user,
        status: 400,
        headers: () => ({ "user-token": userToken(user) }),
      })),
    ])
  )("reject $route from $caller", async ({ send, headers, status }) => {
    const response = await send().set(headers());

    expect(response.status).toBe(status);
    expect(httpDoubles.teams.insertOne).not.toHaveBeenCalled();
    expect(httpDoubles.teams.updateOne).not.toHaveBeenCalled();
    expect(httpDoubles.teams.deleteOne).not.toHaveBeenCalled();
    expect(httpDoubles.projects.updateMany).not.toHaveBeenCalled();
  });
});

describe("team listing", () => {
  it.each([
    { caller: "admin-user", filter: {} },
    {
      caller: "owner-user",
      filter: { $or: [{ members: "owner-user" }, { viewers: "owner-user" }] },
    },
  ])("lists teams by name for $caller", async ({ caller, filter }) => {
    httpDoubles.teamsCursor.toArray.mockResolvedValue([teamFixture()]);

    const response = await context.request
      .get("/api/teams")
      .set("user-token", userToken(caller));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        _id: "team-1",
        name: "Builders",
        members: ["owner-user"],
        createdAt: "2025-06-01T00:00:00.000Z",
        createdBy: { _id: "admin-user" },
      },
    ]);
    expect(httpDoubles.teams.find).toHaveBeenCalledExactlyOnceWith(filter, {
      collation: { locale: "en", strength: 2 },
    });
    expect(httpDoubles.teamsCursor.sort).toHaveBeenCalledWith({ name: 1 });
  });

  it("rejects anonymous callers", async () => {
    const response = await context.request.get("/api/teams");

    expect(response.status).toBe(401);
    expect(httpDoubles.teams.find).not.toHaveBeenCalled();
  });
});

describe("team reads", () => {
  it.each([
    { caller: "admin-user", status: 200 },
    { caller: "owner-user", status: 200 },
    { caller: "other-user", status: 404 },
  ])("answers $status to $caller", async ({ caller, status }) => {
    httpDoubles.teams.findOne.mockResolvedValue(teamFixture());

    const response = await context.request
      .get("/api/teams/team-1")
      .set("user-token", userToken(caller));

    expect(response.status).toBe(status);
    expect(httpDoubles.teams.findOne).toHaveBeenCalledWith({ _id: "team-1" });
  });

  it("answers 200 to a viewer of the team", async () => {
    httpDoubles.teams.findOne.mockResolvedValue({
      ...teamFixture(),
      viewers: ["other-user"],
    });

    const response = await context.request
      .get("/api/teams/team-1")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(200);
    expect(response.body.viewers).toEqual(["other-user"]);
  });

  it("answers 404 for a missing team", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(null);

    const response = await context.request
      .get("/api/teams/missing")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(404);
  });

  it("rejects anonymous callers", async () => {
    const response = await context.request.get("/api/teams/team-1");

    expect(response.status).toBe(401);
    expect(httpDoubles.teams.findOne).not.toHaveBeenCalled();
  });
});

describe("team creation", () => {
  it("stores a trimmed name and deduplicated members", async () => {
    knownUsers("owner-user", "other-user");

    const response = await context.request
      .post("/api/teams")
      .set("user-token", userToken("admin-user"))
      .send({
        name: "  Builders ",
        members: ["owner-user", "other-user", "owner-user"],
      });

    const expected = {
      _id: "http-generated-id",
      name: "Builders",
      members: ["owner-user", "other-user"],
      viewers: [],
      createdAt: HTTP_TEST_TIME,
      createdBy: { _id: "admin-user" },
    };
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      ...expected,
      createdAt: HTTP_TEST_TIME.toISOString(),
    });
    expect(httpDoubles.teams.insertOne).toHaveBeenCalledExactlyOnceWith(
      expected
    );
    expect(httpDoubles.users.find).toHaveBeenCalledExactlyOnceWith(
      { _id: { $in: ["owner-user", "other-user"] } },
      { projection: { _id: 1 } }
    );
  });

  it("creates a team without members", async () => {
    const response = await context.request
      .post("/api/teams")
      .set("user-token", userToken("admin-user"))
      .send({ name: "Empty" });

    expect(response.status).toBe(200);
    expect(response.body.members).toEqual([]);
    expect(httpDoubles.users.find).not.toHaveBeenCalled();
  });

  it.each([
    { name: "a blank name", body: { name: "   " } },
    { name: "no name", body: {} },
    { name: "a non-string name", body: { name: 5 } },
    { name: "a too long name", body: { name: "x".repeat(101) } },
    { name: "members that aren't a list", body: { name: "A", members: "a" } },
    { name: "non-string members", body: { name: "A", members: [1] } },
    { name: "viewers that aren't a list", body: { name: "A", viewers: "a" } },
  ])("rejects $name", async ({ body }) => {
    const response = await context.request
      .post("/api/teams")
      .set("user-token", userToken("admin-user"))
      .send(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.teams.insertOne).not.toHaveBeenCalled();
  });

  it("stores viewers apart from members", async () => {
    knownUsers("owner-user", "other-user");

    const response = await context.request
      .post("/api/teams")
      .set("user-token", userToken("admin-user"))
      .send({
        name: "Builders",
        members: ["owner-user"],
        viewers: ["other-user", "other-user"],
      });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      members: ["owner-user"],
      viewers: ["other-user"],
    });
    expect(httpDoubles.teams.insertOne).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        members: ["owner-user"],
        viewers: ["other-user"],
      })
    );
  });

  it("rejects a user who is both a member and a viewer", async () => {
    knownUsers("owner-user", "other-user");

    const response = await context.request
      .post("/api/teams")
      .set("user-token", userToken("admin-user"))
      .send({
        name: "Builders",
        members: ["owner-user", "other-user"],
        viewers: ["other-user"],
      });

    expect(response.status).toBe(400);
    expect(response.text).toBe(
      "Users can't be both members and viewers: other-user"
    );
    expect(httpDoubles.teams.insertOne).not.toHaveBeenCalled();
  });

  it("rejects unknown users", async () => {
    knownUsers("owner-user");

    const response = await context.request
      .post("/api/teams")
      .set("user-token", userToken("admin-user"))
      .send({ name: "Builders", members: ["owner-user", "ghost"] });

    expect(response.status).toBe(400);
    expect(response.text).toBe("Unknown users: ghost");
    expect(httpDoubles.teams.insertOne).not.toHaveBeenCalled();
  });

  it("reports a taken name", async () => {
    httpDoubles.teams.insertOne.mockRejectedValue(duplicateName());

    const response = await context.request
      .post("/api/teams")
      .set("user-token", userToken("admin-user"))
      .send({ name: "builders" });

    expect(response.status).toBe(409);
    expect(response.text).toBe("A team with this name already exists");
  });
});

describe("team updates", () => {
  beforeEach(() => {
    httpDoubles.teams.updateOne.mockResolvedValue({ matchedCount: 1 });
  });

  it("changes the name and members", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(teamFixture());
    knownUsers("other-user");

    const response = await context.request
      .patch("/api/teams/team-1")
      .set("user-token", userToken("admin-user"))
      .send({ name: " Renamed ", members: ["other-user", "other-user"] });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: "team-1",
      name: "Renamed",
      members: ["other-user"],
    });
    expect(httpDoubles.teams.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "team-1", viewers: { $nin: ["other-user"] } },
      { $set: { name: "Renamed", members: ["other-user"] } }
    );
  });

  it("changes the viewers", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(teamFixture());
    knownUsers("other-user");

    const response = await context.request
      .patch("/api/teams/team-1")
      .set("user-token", userToken("admin-user"))
      .send({ viewers: ["other-user"] });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      members: ["owner-user"],
      viewers: ["other-user"],
    });
    expect(httpDoubles.teams.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "team-1", members: { $nin: ["other-user"] } },
      { $set: { viewers: ["other-user"] } }
    );
  });

  it("refuses viewers when the members changed meanwhile", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(teamFixture());
    httpDoubles.teams.updateOne.mockResolvedValue({ matchedCount: 0 });
    knownUsers("other-user");

    const response = await context.request
      .patch("/api/teams/team-1")
      .set("user-token", userToken("admin-user"))
      .send({ viewers: ["other-user"] });

    expect(response.status).toBe(409);
    expect(response.text).toBe("The team changed meanwhile: reload it");
  });

  it("rejects a viewer who is a stored member", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(teamFixture());
    knownUsers("owner-user");

    const response = await context.request
      .patch("/api/teams/team-1")
      .set("user-token", userToken("admin-user"))
      .send({ viewers: ["owner-user"] });

    expect(response.status).toBe(400);
    expect(response.text).toBe(
      "Users can't be both members and viewers: owner-user"
    );
    expect(httpDoubles.teams.updateOne).not.toHaveBeenCalled();
  });

  it("keeps fields that are left out", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(teamFixture());

    const response = await context.request
      .patch("/api/teams/team-1")
      .set("user-token", userToken("admin-user"))
      .send({ members: [] });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ name: "Builders", members: [] });
    expect(httpDoubles.teams.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "team-1", viewers: { $nin: [] } },
      { $set: { members: [] } }
    );
  });

  it("answers 404 for a missing team", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(null);

    const response = await context.request
      .patch("/api/teams/missing")
      .set("user-token", userToken("admin-user"))
      .send({ name: "Renamed" });

    expect(response.status).toBe(404);
    expect(httpDoubles.teams.updateOne).not.toHaveBeenCalled();
  });

  it("rejects a blank name", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(teamFixture());

    const response = await context.request
      .patch("/api/teams/team-1")
      .set("user-token", userToken("admin-user"))
      .send({ name: "" });

    expect(response.status).toBe(400);
    expect(httpDoubles.teams.updateOne).not.toHaveBeenCalled();
  });

  it("rejects unknown users", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(teamFixture());

    const response = await context.request
      .patch("/api/teams/team-1")
      .set("user-token", userToken("admin-user"))
      .send({ members: ["ghost"] });

    expect(response.status).toBe(400);
    expect(response.text).toBe("Unknown users: ghost");
    expect(httpDoubles.teams.updateOne).not.toHaveBeenCalled();
  });

  it("reports a taken name", async () => {
    httpDoubles.teams.findOne.mockResolvedValue(teamFixture());
    httpDoubles.teams.updateOne.mockRejectedValue(duplicateName());

    const response = await context.request
      .patch("/api/teams/team-1")
      .set("user-token", userToken("admin-user"))
      .send({ name: "Others" });

    expect(response.status).toBe(409);
    expect(response.text).toBe("A team with this name already exists");
  });
});

describe("team deletion", () => {
  it("deletes the team and makes its projects personal", async () => {
    httpDoubles.teams.deleteOne.mockResolvedValue({ deletedCount: 1 });

    const response = await context.request
      .delete("/api/teams/team-1")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(204);
    expect(httpDoubles.teams.deleteOne).toHaveBeenCalledExactlyOnceWith({
      _id: "team-1",
    });
    expect(httpDoubles.projects.updateMany).toHaveBeenCalledExactlyOnceWith(
      { "team._id": "team-1" },
      { $unset: { team: "" } }
    );
  });

  it("answers 404 for a missing team", async () => {
    httpDoubles.teams.deleteOne.mockResolvedValue({ deletedCount: 0 });

    const response = await context.request
      .delete("/api/teams/missing")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.updateMany).not.toHaveBeenCalled();
  });
});
