import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

// Locked Projects (ADR 0019): owner-user owns the project, shared with
// "team-a" whose other member is member-user; admin-user is in no Team.
const LOCK = {
  createdBy: { _id: "admin-user" },
  createdAt: new Date("2025-02-01T00:00:00.000Z"),
};
const LOCKED_MESSAGE =
  "This project is locked: only an admin can deploy it, delete its live deploys or delete the project";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  deployStore.clear();
  scenario.users.set("member-user", httpUserFixture("member-user"));
  Object.assign(scenario.project, { team: { _id: "team-a" } });
  httpDoubles.teams.findOne.mockImplementation(async ({ _id, members }) =>
    _id === "team-a" && ["owner-user", "member-user"].includes(members)
      ? { _id }
      : null
  );
  httpDoubles.projects.updateOne.mockResolvedValue({ matchedCount: 1 });
  context = await createHttpApp([() => import("api/projects")]);
});

function locked() {
  Object.assign(scenario.project, { lock: structuredClone(LOCK) });
}

function deploy(user: string) {
  return context.request
    .post("/api/projects/project-http/deploy")
    .set("user-token", userToken(user))
    .send({
      prefix: user,
      slug: "summarizer",
      whatIsChanged: "First version of the API",
    });
}

function remove(user: string) {
  return context.request
    .delete("/api/projects/project-http")
    .set("user-token", userToken(user));
}

describe("a locked Project", () => {
  it.each(["owner-user", "member-user"])(
    "refuses a deploy by %s",
    async (user) => {
      locked();

      const response = await deploy(user);

      expect(response.status).toBe(403);
      expect(response.text).toBe(LOCKED_MESSAGE);
      expect(deployStore.stored.size).toBe(0);
    }
  );

  it("refuses a delete by the owner", async () => {
    locked();

    const response = await remove("owner-user");

    expect(response.status).toBe(403);
    expect(response.text).toBe(LOCKED_MESSAGE);
    expect(httpDoubles.projects.deleteOne).not.toHaveBeenCalled();
  });

  it("still hides a delete from a member", async () => {
    locked();

    const response = await remove("member-user");

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.deleteOne).not.toHaveBeenCalled();
  });

  it("still hides it from a user without access", async () => {
    locked();

    const response = await deploy("other-user");

    expect(response.status).toBe(404);
    expect(deployStore.stored.size).toBe(0);
  });

  it("lets an admin deploy and delete it", async () => {
    locked();

    const deployed = await deploy("admin-user");
    const removed = await remove("admin-user");

    expect(deployed.status).toBeLessThan(300);
    expect(deployStore.versionsAt("admin-user/summarizer")).toHaveLength(1);
    expect(removed.status).toBeLessThan(300);
    expect(httpDoubles.projects.deleteOne).toHaveBeenCalledWith({
      _id: "project-http",
    });
  });

  it("lets the owner edit it", async () => {
    locked();

    const response = await context.request
      .post("/api/projects/project-http/settings")
      .set("user-token", userToken("owner-user"))
      .send({ group: "Marketing" });

    expect(response.status).toBeLessThan(300);
  });

  it("keeps the lock out of the Deploy", async () => {
    locked();

    await deploy("admin-user");

    expect(JSON.stringify([...deployStore.stored.values()])).not.toContain(
      '"lock"'
    );
    expect(JSON.stringify([...deployStore.live.values()])).not.toContain(
      '"lock"'
    );
  });

  it("names who locked it", async () => {
    locked();
    httpDoubles.users.find.mockImplementation(() => ({
      toArray: async () => [{ _id: "admin-user", name: "Ada Admin" }],
    }));

    const response = await context.request
      .get("/api/projects/project-http")
      .set("user-token", userToken("owner-user"));

    expect(response.body.lock).toEqual({
      createdBy: { _id: "admin-user", name: "Ada Admin" },
      createdAt: "2025-02-01T00:00:00.000Z",
    });
  });
});

describe("locking a Project", () => {
  it("lets an admin lock it", async () => {
    const response = await context.request
      .put("/api/projects/project-http/lock")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body.createdBy._id).toBe("admin-user");
    expect(httpDoubles.projects.updateOne).toHaveBeenCalledWith(
      { _id: "project-http", lock: { $exists: false } },
      {
        $set: {
          lock: {
            createdBy: { _id: "admin-user" },
            createdAt: expect.any(Date),
          },
        },
      }
    );
  });

  it("keeps the first lock of a locked Project", async () => {
    locked();

    const response = await context.request
      .put("/api/projects/project-http/lock")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body.createdAt).toBe("2025-02-01T00:00:00.000Z");
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("lets an admin unlock it", async () => {
    locked();

    const response = await context.request
      .delete("/api/projects/project-http/lock")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBeLessThan(300);
    expect(httpDoubles.projects.updateOne).toHaveBeenCalledWith(
      { _id: "project-http" },
      { $unset: { lock: "" } }
    );
  });

  it.each([
    { method: "put", user: "owner-user" },
    { method: "delete", user: "owner-user" },
    { method: "put", user: "member-user" },
  ] as const)("refuses $method by $user", async ({ method, user }) => {
    locked();

    const response = await context.request[method](
      "/api/projects/project-http/lock"
    ).set("user-token", userToken(user));

    expect(response.status).toBe(403);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("hides it from a user without access", async () => {
    const response = await context.request
      .put("/api/projects/project-http/lock")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });
});
