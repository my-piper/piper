import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import bcrypt from "bcrypt";
import { beforeEach, describe, expect, it, vi } from "vitest";

const CURSOR = "01HZY0000000000000000000AB";
const NEW_ID = "a1b2c3d4e5";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  // the harness ID is longer than a real one, which the user schema checks
  vi.doMock("utils/string", () => ({ sid: () => NEW_ID }));
  context = await createHttpApp([
    () => import("api/users/list"),
    () => import("api/users/add-user"),
    () => import("api/users/get-user"),
    () => import("api/users/update-user"),
    () => import("api/users/delete-user"),
  ]);
});

const adminRoutes = [
  { route: "GET /api/users", send: () => context.request.get("/api/users") },
  {
    route: "POST /api/users",
    send: () =>
      context.request
        .post("/api/users")
        .send({ _id: "created", email: "created@example.com" }),
  },
  {
    route: "PATCH /api/users/:_id",
    send: () =>
      context.request.patch("/api/users/other-user").send({
        _id: "other-user",
        email: "other-user@example.com",
        roles: ["admin"],
      }),
  },
  {
    route: "DELETE /api/users/:_id",
    send: () => context.request.delete("/api/users/other-user"),
  },
];

describe("admin user routes", () => {
  it.each(
    adminRoutes.flatMap((route) => [
      { ...route, caller: "anonymous", headers: () => ({}), status: 401 },
      ...["owner-user", "editor-user"].map((user) => ({
        ...route,
        caller: user,
        status: 400,
        // Sign during the test so tokens use the scenario clock.
        headers: () => ({ "user-token": userToken(user) }),
      })),
    ])
  )("reject $route from $caller", async ({ send, headers, status }) => {
    const response = await send().set(headers());

    expect(response.status).toBe(status);
    expect(httpDoubles.users.find).not.toHaveBeenCalled();
    expect(httpDoubles.users.insertOne).not.toHaveBeenCalled();
    expect(httpDoubles.users.updateOne).not.toHaveBeenCalled();
    expect(httpDoubles.users.deleteOne).not.toHaveBeenCalled();
  });
});

describe("user listing", () => {
  it("returns the newest page of users without password hashes", async () => {
    httpDoubles.usersCursor.toArray.mockResolvedValue([
      { _id: "owner-user", email: "owner-user@example.com" },
    ]);

    const response = await context.request
      .get("/api/users")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { _id: "owner-user", email: "owner-user@example.com" },
    ]);
    const [filter, { projection }] = httpDoubles.users.find.mock.calls[0];
    expect(filter).toEqual({});
    expect(projection).not.toHaveProperty("password");
    expect(httpDoubles.usersCursor.sort).toHaveBeenCalledWith({ cursor: -1 });
    expect(httpDoubles.usersCursor.limit).toHaveBeenCalledWith(30);
  });

  it("filters by case-insensitive email search and cursor", async () => {
    const response = await context.request
      .get("/api/users")
      .query({ search: "Example", cursor: CURSOR })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.users.find.mock.calls[0][0]).toEqual({
      email: { $regex: /Example/i },
      cursor: { $lt: CURSOR },
    });
  });

  it("treats search text literally", async () => {
    const response = await context.request
      .get("/api/users")
      .query({ search: "a(b" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
  });

  it("returns just the users with the given IDs, without paging", async () => {
    const response = await context.request
      .get("/api/users")
      .query({ ids: "owner-user,editor-user", cursor: CURSOR })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.users.find.mock.calls[0][0]).toEqual({
      _id: { $in: ["owner-user", "editor-user"] },
    });
    expect(httpDoubles.usersCursor.limit).not.toHaveBeenCalled();
  });

  it("returns every user with the given IDs, whatever the page size", async () => {
    const response = await context.request
      .get("/api/users")
      .query({ ids: "owner-user,editor-user", limit: "1" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.usersCursor.limit).not.toHaveBeenCalled();
  });

  it("matches the search among the given IDs", async () => {
    const response = await context.request
      .get("/api/users")
      .query({ ids: "owner-user,editor-user", search: "owner" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.users.find.mock.calls[0][0]).toEqual({
      email: { $regex: /owner/i },
      _id: { $in: ["owner-user", "editor-user"] },
    });
  });

  it.each([
    {
      name: "more than 100 IDs",
      ids: Array.from({ length: 101 }, (_, i) => `user-${i}`).join(","),
    },
    { name: "an empty ID", ids: "owner-user,,editor-user" },
    { name: "an empty list", ids: "" },
  ])("rejects $name", async ({ ids }) => {
    const response = await context.request
      .get("/api/users")
      .query({ ids })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(400);
    expect(httpDoubles.users.find).not.toHaveBeenCalled();
  });

  it("accepts 100 IDs", async () => {
    const ids = Array.from({ length: 100 }, (_, i) => `user-${i}`);

    const response = await context.request
      .get("/api/users")
      .query({ ids: ids.join(",") })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.users.find.mock.calls[0][0]).toEqual({
      _id: { $in: ids },
    });
  });

  it("rejects a malformed cursor", async () => {
    const response = await context.request
      .get("/api/users")
      .query({ cursor: "not-a-ulid" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(400);
    expect(httpDoubles.users.find).not.toHaveBeenCalled();
  });
});

// ADR 0028: keyset `cursor`, newest first, optional `limit`, bare array
describe("user list paging", () => {
  it("answers a page as a bare array, newest first", async () => {
    httpDoubles.usersCursor.toArray.mockResolvedValue([
      { _id: "editor-user", cursor: CURSOR },
      { _id: "owner-user", cursor: "01HZY0000000000000000000AA" },
    ]);

    const response = await context.request
      .get("/api/users")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { _id: "editor-user", cursor: CURSOR },
      { _id: "owner-user", cursor: "01HZY0000000000000000000AA" },
    ]);
    expect(httpDoubles.usersCursor.sort).toHaveBeenCalledExactlyOnceWith({
      cursor: -1,
    });
  });

  it("reads the users before a cursor", async () => {
    const response = await context.request
      .get("/api/users")
      .query({ cursor: CURSOR })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.users.find.mock.calls[0][0]).toEqual({
      cursor: { $lt: CURSOR },
    });
  });

  it.each(["short", `${CURSOR}0`, "01HZY0000000000000000000A$"])(
    "rejects the cursor %s",
    async (cursor) => {
      const response = await context.request
        .get("/api/users")
        .query({ cursor })
        .set("user-token", userToken("admin-user"));

      expect(response.status).toBe(400);
      expect(httpDoubles.users.find).not.toHaveBeenCalled();
    }
  );

  it("reads 30 users without a page size", async () => {
    const response = await context.request
      .get("/api/users")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.usersCursor.limit).toHaveBeenCalledExactlyOnceWith(30);
  });

  it.each([
    { limit: "1", read: 1 },
    { limit: "50", read: 50 },
    { limit: "100", read: 100 },
  ])("reads $read users for the page size $limit", async ({ limit, read }) => {
    const response = await context.request
      .get("/api/users")
      .query({ limit })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.usersCursor.limit).toHaveBeenCalledExactlyOnceWith(read);
  });

  it.each(["0", "-1", "101", "2.5", "many", ""])(
    "rejects the page size %j",
    async (limit) => {
      const response = await context.request
        .get("/api/users")
        .query({ limit })
        .set("user-token", userToken("admin-user"));

      expect(response.status).toBe(400);
      expect(httpDoubles.users.find).not.toHaveBeenCalled();
    }
  );

  it("pages a search with its page size", async () => {
    const response = await context.request
      .get("/api/users")
      .query({ search: "example", cursor: CURSOR, limit: "5" })
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(httpDoubles.users.find.mock.calls[0][0]).toEqual({
      email: { $regex: /example/i },
      cursor: { $lt: CURSOR },
    });
    expect(httpDoubles.usersCursor.limit).toHaveBeenCalledExactlyOnceWith(5);
  });
});

describe("user creation", () => {
  it("hashes the password and omits it from the response", async () => {
    const response = await context.request
      .post("/api/users")
      .set("user-token", userToken("admin-user"))
      .send({
        _id: "created",
        email: "created@example.com",
        password: "created-password",
        roles: ["editor"],
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      _id: NEW_ID,
      prefix: NEW_ID,
      name: "created",
      email: "created@example.com",
      roles: ["editor"],
      createdAt: HTTP_TEST_TIME.toISOString(),
      cursor: "http-generated-cursor",
    });
    const [document] = httpDoubles.users.insertOne.mock.calls[0];
    expect(await bcrypt.compare("created-password", document.password)).toBe(
      true
    );
  });

  it("keeps a given display name", async () => {
    const response = await context.request
      .post("/api/users")
      .set("user-token", userToken("admin-user"))
      .send({ _id: "created", name: "Jürgen Müller", email: "a@example.com" });

    expect(response.status).toBe(200);
    expect(response.body.name).toBe("Jürgen Müller");
    expect(httpDoubles.users.insertOne.mock.calls[0][0].name).toBe(
      "Jürgen Müller"
    );
  });

  it.each([
    { name: "a blank name", value: "   " },
    { name: "an empty name", value: "" },
    { name: "a too long name", value: "x".repeat(65) },
    { name: "a name with a newline", value: "Jane\nDoe" },
    { name: "a name with surrounding spaces", value: " Jane" },
  ])("rejects $name with the user schema", async ({ value }) => {
    const response = await context.request
      .post("/api/users")
      .set("user-token", userToken("admin-user"))
      .send({ _id: "created", name: value, email: "a@example.com" });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("User schema invalid");
    expect(httpDoubles.users.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "a supplied ID and prefix",
      body: {
        _id: "chosen-login",
        prefix: "chosen",
        email: "a@example.com",
      },
    },
    { name: "an invalid login", body: { _id: "No", email: "a@example.com" } },
  ])("ignores $name and creates an opaque ID", async ({ body }) => {
    const response = await context.request
      .post("/api/users")
      .set("user-token", userToken("admin-user"))
      .send(body);
    const [document] = httpDoubles.users.insertOne.mock.calls[0];

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ _id: NEW_ID, prefix: NEW_ID });
    expect(document).toMatchObject({ _id: NEW_ID, prefix: NEW_ID });
  });

  it.each([
    {
      name: "an unknown role",
      body: { _id: "created", email: "a@example.com", roles: ["root"] },
    },
    {
      name: "an unexpected field",
      body: {
        _id: "created",
        email: "a@example.com",
        provider: "google",
      },
    },
  ])("rejects $name with the user schema", async ({ body }) => {
    const response = await context.request
      .post("/api/users")
      .set("user-token", userToken("admin-user"))
      .send(body);

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("User schema invalid");
    expect(httpDoubles.users.insertOne).not.toHaveBeenCalled();
  });

  it("reports an existing user", async () => {
    httpDoubles.users.insertOne.mockRejectedValue({ code: 11000 });

    const response = await context.request
      .post("/api/users")
      .set("user-token", userToken("admin-user"))
      .send({ _id: "owner-user", email: "owner-user@example.com" });

    expect(response.status).toBe(400);
    expect(response.text).toBe("User exists");
  });
});

describe("user reads", () => {
  it("returns public profile fields to a logged-in user", async () => {
    const response = await context.request
      .get("/api/users/admin-user")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      _id: "admin-user",
      email: "admin-user@example.com",
      roles: ["admin"],
    });
  });

  it("returns no content for a missing user", async () => {
    const response = await context.request
      .get("/api/users/missing-user")
      .set("user-token", userToken());

    expect(response.status).toBe(204);
  });

  it("rejects anonymous reads", async () => {
    const response = await context.request.get("/api/users/admin-user");

    expect(response.status).toBe(401);
  });
});

describe("user updates", () => {
  it("lets an admin change roles and hashes a new password", async () => {
    const response = await context.request
      .patch("/api/users/owner-user")
      .set("user-token", userToken("admin-user"))
      .send({
        _id: "owner-user",
        email: "owner-user@example.com",
        roles: ["editor"],
        password: "changed-password",
      });

    expect(response.status).toBe(200);
    const [filter, { $set }] = httpDoubles.users.updateOne.mock.calls[0];
    expect(filter).toEqual({ _id: "owner-user" });
    expect($set).toMatchObject({ roles: ["editor"] });
    expect(await bcrypt.compare("changed-password", $set.password)).toBe(true);
  });

  it("does not return the password hash", async () => {
    const response = await context.request
      .patch("/api/users/owner-user")
      .set("user-token", userToken("admin-user"))
      .send({
        _id: "owner-user",
        email: "owner-user@example.com",
        password: "changed-password",
      });

    expect(response.body).not.toHaveProperty("password");
  });

  it("rejects fields outside the user schema", async () => {
    const response = await context.request
      .patch("/api/users/owner-user")
      .set("user-token", userToken("admin-user"))
      .send({
        _id: "owner-user",
        email: "owner-user@example.com",
        provider: "google",
      });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe("User schema invalid");
    expect(httpDoubles.users.updateOne).not.toHaveBeenCalled();
  });
});

describe("user deletion", () => {
  it.each([
    { deletedCount: 1, status: 204 },
    { deletedCount: 0, status: 404 },
  ])(
    "returns $status when $deletedCount users are deleted",
    async ({ deletedCount, status }) => {
      httpDoubles.users.deleteOne.mockResolvedValue({ deletedCount });

      const response = await context.request
        .delete("/api/users/owner-user")
        .set("user-token", userToken("admin-user"));

      expect(response.status).toBe(status);
      expect(httpDoubles.users.deleteOne).toHaveBeenCalledExactlyOnceWith({
        _id: "owner-user",
      });
    }
  );

  it("removes the deleted user from all teams", async () => {
    httpDoubles.users.deleteOne.mockResolvedValue({ deletedCount: 1 });

    const response = await context.request
      .delete("/api/users/owner-user")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(204);
    expect(httpDoubles.teams.updateMany).toHaveBeenCalledExactlyOnceWith(
      { $or: [{ members: "owner-user" }, { viewers: "owner-user" }] },
      { $pull: { members: "owner-user", viewers: "owner-user" } }
    );
  });

  it("deletes the user's API tokens", async () => {
    httpDoubles.users.deleteOne.mockResolvedValue({ deletedCount: 1 });

    const response = await context.request
      .delete("/api/users/owner-user")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(204);
    expect(httpDoubles.apiTokens.deleteMany).toHaveBeenCalledExactlyOnceWith({
      user: "owner-user",
    });
  });

  it("leaves teams alone when the user is missing", async () => {
    httpDoubles.users.deleteOne.mockResolvedValue({ deletedCount: 0 });

    const response = await context.request
      .delete("/api/users/missing-user")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.teams.updateMany).not.toHaveBeenCalled();
    expect(httpDoubles.apiTokens.deleteMany).not.toHaveBeenCalled();
  });
});
