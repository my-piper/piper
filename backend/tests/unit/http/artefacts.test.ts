import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

const CURSOR = "01JF8Z3K9QW7X2M4N6P8R0T1VY";
const OLDER = "01JF8Z3K9QW7X2M4N6P8R0T1VX";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([() => import("api/artefacts/list")]);
});

describe("artefact listing", () => {
  it("rejects an anonymous request", async () => {
    const response = await context.request.get("/api/artefacts");

    expect(response.status).toBe(401);
    expect(httpDoubles.launchArtefacts.find).not.toHaveBeenCalled();
  });

  it.each([
    { user: "owner-user", filter: { "launchedBy._id": "owner-user" } },
    { user: "editor-user", filter: { "launchedBy._id": "editor-user" } },
    { user: "admin-user", filter: {} },
  ])("reads the artefacts of $user by $filter", async ({ user, filter }) => {
    const response = await context.request
      .get("/api/artefacts")
      .set("user-token", userToken(user));

    expect(response.status).toBe(200);
    expect(httpDoubles.launchArtefacts.find.mock.calls[0][0]).toEqual(filter);
  });
});

// ADR 0028: keyset `cursor`, newest first, optional `limit`, bare array
describe("artefact list paging", () => {
  it("answers a page as a bare array, newest first", async () => {
    httpDoubles.launchArtefactsCursor.toArray.mockResolvedValue([
      { _id: "artefact-2", cursor: CURSOR },
      { _id: "artefact-1", cursor: OLDER },
    ]);

    const response = await context.request
      .get("/api/artefacts")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { _id: "artefact-2", cursor: CURSOR },
      { _id: "artefact-1", cursor: OLDER },
    ]);
    expect(
      httpDoubles.launchArtefactsCursor.sort
    ).toHaveBeenCalledExactlyOnceWith({
      cursor: -1,
    });
  });

  it("reads the artefacts before a cursor", async () => {
    const response = await context.request
      .get("/api/artefacts")
      .query({ cursor: CURSOR })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.launchArtefacts.find.mock.calls[0][0]).toEqual({
      "launchedBy._id": "owner-user",
      cursor: { $lt: CURSOR },
    });
  });

  it.each(["short", `${CURSOR}0`, "01JF8Z3K9QW7X2M4N6P8R0T1V$"])(
    "rejects the cursor %s",
    async (cursor) => {
      const response = await context.request
        .get("/api/artefacts")
        .query({ cursor })
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.launchArtefacts.find).not.toHaveBeenCalled();
    }
  );

  it("rejects a cursor that is not a string", async () => {
    const response = await context.request
      .get(`/api/artefacts?cursor[$gt]=${CURSOR}`)
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.launchArtefacts.find).not.toHaveBeenCalled();
  });

  it("reads 20 artefacts without a page size", async () => {
    const response = await context.request
      .get("/api/artefacts")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(
      httpDoubles.launchArtefactsCursor.limit
    ).toHaveBeenCalledExactlyOnceWith(20);
  });

  it.each([
    { limit: "1", read: 1 },
    { limit: "50", read: 50 },
    { limit: "100", read: 100 },
  ])(
    "reads $read artefacts for the page size $limit",
    async ({ limit, read }) => {
      const response = await context.request
        .get("/api/artefacts")
        .query({ limit })
        .set("user-token", userToken());

      expect(response.status).toBe(200);
      expect(
        httpDoubles.launchArtefactsCursor.limit
      ).toHaveBeenCalledExactlyOnceWith(read);
    }
  );

  it.each(["0", "-1", "101", "2.5", "many", ""])(
    "rejects the page size %j",
    async (limit) => {
      const response = await context.request
        .get("/api/artefacts")
        .query({ limit })
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.launchArtefacts.find).not.toHaveBeenCalled();
    }
  );

  it("pages a filtered list with its page size", async () => {
    const response = await context.request
      .get("/api/artefacts")
      .query({
        type: "image",
        project: "project-http",
        launch: "launch0001",
        node: "node_1",
        cursor: CURSOR,
        limit: "5",
      })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.launchArtefacts.find.mock.calls[0][0]).toEqual({
      "launchedBy._id": "owner-user",
      type: "image",
      project: "project-http",
      launch: "launch0001",
      node: "node_1",
      cursor: { $lt: CURSOR },
    });
    expect(
      httpDoubles.launchArtefactsCursor.limit
    ).toHaveBeenCalledExactlyOnceWith(5);
  });
});
