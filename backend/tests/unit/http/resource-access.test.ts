import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

const LAUNCH_ID = "launch0001";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  scenario.users.set("launcher-user", httpUserFixture("launcher-user"));
  httpDoubles.launches.findOne.mockImplementation(async ({ _id }) =>
    _id === LAUNCH_ID
      ? {
          _id,
          launchedBy: { _id: "launcher-user" },
          project: { _id: "project-http", createdBy: { _id: "owner-user" } },
        }
      : null
  );
  httpDoubles.clickhouse.query.mockResolvedValue({
    json: async () => [{ _id: "message-1", launch: LAUNCH_ID }],
  });
  context = await createHttpApp([
    () => import("api/messages"),
    () => import("api/assets/delete-asset"),
    () => import("api/deploys/remove-deploy"),
    () => import("api/artefacts/upload-artefact"),
    () => import("api/batches/list"),
  ]);
});

describe("pipeline messages", () => {
  it("rejects an anonymous request", async () => {
    const response = await context.request
      .get("/api/pipeline-messages")
      .query({ launch: LAUNCH_ID });

    expect(response.status).toBe(401);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it.each([
    { user: "launcher-user", query: { launch: LAUNCH_ID } },
    { user: "owner-user", query: { launch: LAUNCH_ID } },
    { user: "admin-user", query: { launch: LAUNCH_ID } },
    { user: "owner-user", query: { project: "project-http" } },
    { user: "admin-user", query: { project: "project-http" } },
    { user: "admin-user", query: {} },
  ])("lets $user read messages of $query", async ({ user, query }) => {
    const response = await context.request
      .get("/api/pipeline-messages")
      .query(query)
      .set("user-token", userToken(user));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      expect.objectContaining({ launch: LAUNCH_ID }),
    ]);
  });

  it.each([
    { query: { launch: LAUNCH_ID } },
    { query: { launch: "missing001" } },
    { query: { project: "project-http" } },
    { query: { launch: LAUNCH_ID, project: "project-http" } },
  ])("hides messages of $query from another user", async ({ query }) => {
    const response = await context.request
      .get("/api/pipeline-messages")
      .query(query)
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("hides messages of a missing project", async () => {
    httpDoubles.projects.findOne.mockResolvedValue(null);

    const response = await context.request
      .get("/api/pipeline-messages")
      .query({ project: "missing-project" })
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });

  it("refuses every message to a non-admin", async () => {
    const response = await context.request
      .get("/api/pipeline-messages")
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(response.text).toBe("You aren't admin");
    expect(httpDoubles.clickhouse.query).not.toHaveBeenCalled();
  });
});

describe("anonymous requests", () => {
  it.each([
    { method: "delete", path: "/api/assets/asset-1" },
    { method: "delete", path: "/api/deploys/owner-user/summarizer" },
    { method: "delete", path: "/api/deploys/summarizer" },
    { method: "get", path: "/api/batches" },
  ] as const)(
    "rejects an anonymous $method $path",
    async ({ method, path }) => {
      const response = await context.request[method](path);

      expect(response.status).toBe(401);
      expect(response.text).toBe("You aren't logged");
      expect(httpDoubles.assets.deleteOne).not.toHaveBeenCalled();
      expect(httpDoubles.deploys.deleteOne).not.toHaveBeenCalled();
      expect(httpDoubles.batches.find).not.toHaveBeenCalled();
    }
  );
});

describe("deleting an asset", () => {
  it.each([
    {
      user: "owner-user",
      filter: { _id: "asset-1", "createdBy._id": "owner-user" },
    },
    { user: "admin-user", filter: { _id: "asset-1" } },
  ])("deletes the asset for $user", async ({ user, filter }) => {
    httpDoubles.assets.deleteOne.mockResolvedValue({ deletedCount: 1 });

    const response = await context.request
      .delete("/api/assets/asset-1")
      .set("user-token", userToken(user));

    expect(response.status).toBe(204);
    expect(httpDoubles.assets.deleteOne).toHaveBeenCalledWith(filter);
  });

  it("hides another user's asset", async () => {
    httpDoubles.assets.deleteOne.mockResolvedValue({ deletedCount: 0 });

    const response = await context.request
      .delete("/api/assets/asset-1")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.assets.deleteOne).toHaveBeenCalledWith({
      _id: "asset-1",
      "createdBy._id": "other-user",
    });
  });
});

describe("removing a Deploy", () => {
  // The stored Deploys and live keys. deleteOne removes the first Deploy every
  // filter field matches, a `null` prefix matching a Deploy stored without one,
  // as MongoDB does; del removes a key and counts it, as Redis does.
  let deploys: { _id: string; prefix?: string; slug: string }[];
  let keys: Set<string>;

  beforeEach(() => {
    deploys = [
      {
        _id: "owner-user_summarizer",
        prefix: "owner-user",
        slug: "summarizer",
      },
      { _id: "summarizer", slug: "summarizer" },
      { _id: "owner-user_global", slug: "owner-user_global" },
    ];
    keys = new Set([
      "deploy:owner-user:summarizer",
      "deploy:summarizer",
      "deploy:owner-user_global",
      "deploy:owner-user:live-only",
    ]);
    httpDoubles.deploys.deleteOne.mockImplementation(
      async (filter: Record<string, string | null>) => {
        const index = deploys.findIndex((deploy) =>
          Object.entries(filter).every(
            ([key, value]) => (deploy[key] ?? null) === value
          )
        );
        if (index < 0) return { deletedCount: 0 };
        deploys.splice(index, 1);
        return { deletedCount: 1 };
      }
    );
    httpDoubles.redis.del.mockImplementation(async (key: string) =>
      keys.delete(key) ? 1 : 0
    );
  });

  it.each([{ user: "owner-user" }, { user: "admin-user" }])(
    "removes a prefixed Deploy for $user",
    async ({ user }) => {
      const response = await context.request
        .delete("/api/deploys/owner-user/summarizer")
        .set("user-token", userToken(user));

      expect(response.status).toBe(204);
      expect(httpDoubles.deploys.deleteOne).toHaveBeenCalledExactlyOnceWith({
        _id: "owner-user_summarizer",
        prefix: "owner-user",
        slug: "summarizer",
      });
      expect(deploys.map(({ _id }) => _id)).toEqual([
        "summarizer",
        "owner-user_global",
      ]);
      expect(keys.has("deploy:owner-user:summarizer")).toBe(false);
    }
  );

  it.each([
    { user: "other-user", path: "/api/deploys/owner-user/summarizer" },
    { user: "other-user", path: "/api/deploys/owner-user/live-only" },
    { user: "owner-user", path: "/api/deploys/summarizer" },
  ])("hides $path from $user", async ({ user, path }) => {
    const response = await context.request
      .delete(path)
      .set("user-token", userToken(user));

    expect(response.status).toBe(404);
    expect(httpDoubles.redis.del).not.toHaveBeenCalled();
    expect(httpDoubles.deploys.deleteOne).not.toHaveBeenCalled();
  });

  it.each([
    { user: "a1b2c3d4e5", prefix: "jane", status: 204, kept: false },
    { user: "a1b2c3d4e5", prefix: "f6e5d4c3b2", status: 404, kept: true },
    { user: "a1b2c3d4e5", prefix: "a1b2c3d4e5", status: 404, kept: true },
    { user: "f6e5d4c3b2", prefix: "f6e5d4c3b2", status: 204, kept: false },
    { user: "f6e5d4c3b2", prefix: "jane", status: 404, kept: true },
  ])(
    "answers $status to $user removing a Deploy under prefix $prefix",
    async ({ user, prefix, status, kept }) => {
      scenario.users.set(
        "a1b2c3d4e5",
        httpUserFixture("a1b2c3d4e5", [], { prefix: "jane" })
      );
      scenario.users.set(
        "f6e5d4c3b2",
        httpUserFixture("f6e5d4c3b2", [], { prefix: "f6e5d4c3b2" })
      );
      deploys.push({ _id: `${prefix}_notes`, prefix, slug: "notes" });
      keys.add(`deploy:${prefix}:notes`);

      const response = await context.request
        .delete(`/api/deploys/${prefix}/notes`)
        .set("user-token", userToken(user));

      expect(response.status).toBe(status);
      expect(keys.has(`deploy:${prefix}:notes`)).toBe(kept);
    }
  );

  it("keeps an unprefixed Deploy whose ID a prefix and slug spell out", async () => {
    const response = await context.request
      .delete("/api/deploys/owner-user/global")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(deploys).toHaveLength(3);
    expect(keys.has("deploy:owner-user_global")).toBe(true);
  });

  it("answers 404 for a missing Deploy", async () => {
    const response = await context.request
      .delete("/api/deploys/owner-user/missing")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(deploys).toHaveLength(3);
    expect(keys.size).toBe(4);
  });

  it("removes a Deploy that is only live", async () => {
    const response = await context.request
      .delete("/api/deploys/owner-user/live-only")
      .set("user-token", userToken());

    expect(response.status).toBe(204);
    expect(keys.has("deploy:owner-user:live-only")).toBe(false);
    expect(deploys).toHaveLength(3);
  });

  it("removes the stored Deploy on a retry after its live copy is gone", async () => {
    keys.delete("deploy:owner-user:summarizer");

    const response = await context.request
      .delete("/api/deploys/owner-user/summarizer")
      .set("user-token", userToken());

    expect(response.status).toBe(204);
    expect(deploys.map(({ _id }) => _id)).not.toContain(
      "owner-user_summarizer"
    );
  });

  it("removes an unprefixed Deploy for an admin", async () => {
    const response = await context.request
      .delete("/api/deploys/summarizer")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(204);
    expect(httpDoubles.deploys.deleteOne).toHaveBeenCalledExactlyOnceWith({
      _id: "summarizer",
      prefix: null,
      slug: "summarizer",
    });
    expect(keys.has("deploy:summarizer")).toBe(false);
  });
});

describe("uploading an artefact", () => {
  it("rejects an anonymous upload", async () => {
    const response = await context.request
      .post("/api/artefacts")
      .attach("file", Buffer.from("text"), {
        filename: "a.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(401);
    expect(httpDoubles.storage.artefact).not.toHaveBeenCalled();
  });

  it("stores an upload of a logged-in user", async () => {
    httpDoubles.storage.artefact.mockResolvedValue("https://cdn/a.png");

    const response = await context.request
      .post("/api/artefacts")
      .set("user-token", userToken())
      .attach("file", Buffer.from("text"), {
        filename: "a.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ url: "https://cdn/a.png" });
  });
});

describe("listing batches", () => {
  it.each([
    { user: "owner-user", filter: { "createdBy._id": "owner-user" } },
    { user: "admin-user", filter: {} },
  ])("lists the batches $user may see", async ({ user, filter }) => {
    httpDoubles.batchesCursor.toArray.mockResolvedValue([{ _id: "batch-1" }]);

    const response = await context.request
      .get("/api/batches")
      .set("user-token", userToken(user));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ _id: "batch-1" }]);
    expect(httpDoubles.batches.find).toHaveBeenCalledWith(filter);
  });
});
