import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

const LAUNCH_ID = "launch0001";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  const scenario = httpScenario();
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

    expect(response.status).toBe(400);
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
    expect(response.body.message).toBe("You aren't admin");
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

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("You aren't logged");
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
  // The stored Deploys; deleteOne removes the first one every filter field
  // matches, a `null` prefix matching a Deploy stored without one, as MongoDB does.
  let deploys: { _id: string; prefix?: string; slug: string }[];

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
  });

  it.each([{ user: "owner-user" }, { user: "admin-user" }])(
    "removes a prefixed Deploy for $user",
    async ({ user }) => {
      const response = await context.request
        .delete("/api/deploys/owner-user/summarizer")
        .set("user-token", userToken(user));

      expect(response.status).toBe(204);
      expect(httpDoubles.redis.del).toHaveBeenCalledWith(
        "deploy:owner-user:summarizer"
      );
      expect(deploys.map(({ _id }) => _id)).toEqual([
        "summarizer",
        "owner-user_global",
      ]);
    }
  );

  it("hides another user's Deploy", async () => {
    const response = await context.request
      .delete("/api/deploys/owner-user/summarizer")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
    expect(httpDoubles.redis.del).not.toHaveBeenCalled();
    expect(httpDoubles.deploys.deleteOne).not.toHaveBeenCalled();
  });

  it("keeps an unprefixed Deploy whose ID a prefix and slug spell out", async () => {
    const response = await context.request
      .delete("/api/deploys/owner-user/global")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(httpDoubles.redis.del).not.toHaveBeenCalled();
    expect(deploys).toHaveLength(3);
  });

  it("answers 404 for a missing Deploy", async () => {
    const response = await context.request
      .delete("/api/deploys/owner-user/missing")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(httpDoubles.redis.del).not.toHaveBeenCalled();
  });

  it.each([
    { user: "owner-user", status: 400, left: 3 },
    { user: "admin-user", status: 204, left: 2 },
  ])(
    "answers $status to $user removing an unprefixed Deploy",
    async ({ user, status, left }) => {
      const response = await context.request
        .delete("/api/deploys/summarizer")
        .set("user-token", userToken(user));

      expect(response.status).toBe(status);
      expect(deploys).toHaveLength(left);
    }
  );
});

describe("uploading an artefact", () => {
  it("rejects an anonymous upload", async () => {
    const response = await context.request
      .post("/api/artefacts")
      .attach("file", Buffer.from("text"), {
        filename: "a.png",
        contentType: "image/png",
      });

    expect(response.status).toBe(400);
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
