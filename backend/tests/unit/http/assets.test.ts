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
  context = await createHttpApp([() => import("api/assets/list")]);
});

describe("asset listing", () => {
  it("rejects an anonymous request", async () => {
    const response = await context.request.get("/api/assets");

    expect(response.status).toBe(401);
    expect(httpDoubles.assets.find).not.toHaveBeenCalled();
  });

  it.each([
    { user: "owner-user", filter: { "createdBy._id": "owner-user" } },
    { user: "editor-user", filter: { "createdBy._id": "editor-user" } },
    { user: "admin-user", filter: {} },
  ])("reads the assets of $user by $filter", async ({ user, filter }) => {
    const response = await context.request
      .get("/api/assets")
      .set("user-token", userToken(user));

    expect(response.status).toBe(200);
    expect(httpDoubles.assets.find.mock.calls[0][0]).toEqual(filter);
  });
});

// ADR 0028: keyset `cursor`, newest first, optional `limit`, bare array
describe("asset list paging", () => {
  it("answers a page as a bare array, newest first", async () => {
    httpDoubles.assetsCursor.toArray.mockResolvedValue([
      { _id: "asset-2", cursor: CURSOR },
      { _id: "asset-1", cursor: OLDER },
    ]);

    const response = await context.request
      .get("/api/assets")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { _id: "asset-2", cursor: CURSOR },
      { _id: "asset-1", cursor: OLDER },
    ]);
    expect(httpDoubles.assetsCursor.sort).toHaveBeenCalledExactlyOnceWith({
      cursor: -1,
    });
  });

  it("reads the assets before a cursor", async () => {
    const response = await context.request
      .get("/api/assets")
      .query({ cursor: CURSOR })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.assets.find.mock.calls[0][0]).toEqual({
      "createdBy._id": "owner-user",
      cursor: { $lt: CURSOR },
    });
  });

  it.each(["short", `${CURSOR}0`, "01JF8Z3K9QW7X2M4N6P8R0T1V$"])(
    "rejects the cursor %s",
    async (cursor) => {
      const response = await context.request
        .get("/api/assets")
        .query({ cursor })
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.assets.find).not.toHaveBeenCalled();
    }
  );

  it("rejects a cursor that is not a string", async () => {
    const response = await context.request
      .get(`/api/assets?cursor[$gt]=${CURSOR}`)
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.assets.find).not.toHaveBeenCalled();
  });

  it("reads 30 assets without a page size", async () => {
    const response = await context.request
      .get("/api/assets")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.assetsCursor.limit).toHaveBeenCalledExactlyOnceWith(30);
  });

  it.each([
    { limit: "1", read: 1 },
    { limit: "50", read: 50 },
    { limit: "100", read: 100 },
  ])("reads $read assets for the page size $limit", async ({ limit, read }) => {
    const response = await context.request
      .get("/api/assets")
      .query({ limit })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.assetsCursor.limit).toHaveBeenCalledExactlyOnceWith(
      read
    );
  });

  it.each(["0", "-1", "101", "2.5", "many", ""])(
    "rejects the page size %j",
    async (limit) => {
      const response = await context.request
        .get("/api/assets")
        .query({ limit })
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.assets.find).not.toHaveBeenCalled();
    }
  );

  it("pages a filtered list with its page size", async () => {
    const response = await context.request
      .get("/api/assets")
      .query({
        folder: "folder-1",
        type: "image",
        project: "project-http",
        cursor: CURSOR,
        limit: "5",
      })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.assets.find.mock.calls[0][0]).toEqual({
      "createdBy._id": "owner-user",
      type: "image",
      project: "project-http",
      folder: "folder-1",
      cursor: { $lt: CURSOR },
    });
    expect(httpDoubles.assetsCursor.limit).toHaveBeenCalledExactlyOnceWith(5);
  });
});
