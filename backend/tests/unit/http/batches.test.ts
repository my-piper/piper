import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

// GET /api/batches pages by `createdAt` and `_id`, newest first (#967, ADR
// 0028): the cursor is the `_id` of the last Batch of the page before.

const CREATED_AT = new Date("2026-01-02T00:00:00.000Z");
const NEWEST = { createdAt: -1, _id: -1 };

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([() => import("api/batches/list")]);
});

function list(user: string, query: Record<string, string | number> = {}) {
  return context.request
    .get("/api/batches")
    .query(query)
    .set("user-token", userToken(user));
}

describe("listing batches", () => {
  it.each([
    { user: "owner-user", visible: { "createdBy._id": "owner-user" } },
    { user: "admin-user", visible: {} },
  ])("reads the newest 20 batches $user may see", async ({ user, visible }) => {
    httpDoubles.batchesCursor.toArray.mockResolvedValue([
      { _id: "batch-1", createdAt: CREATED_AT },
    ]);

    const response = await list(user);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { _id: "batch-1", createdAt: CREATED_AT.toISOString() },
    ]);
    expect(httpDoubles.batches.findOne).not.toHaveBeenCalled();
    expect(httpDoubles.batches.find).toHaveBeenCalledWith(visible);
    expect(httpDoubles.batchesCursor.sort).toHaveBeenCalledWith(NEWEST);
    expect(httpDoubles.batchesCursor.limit).toHaveBeenCalledWith(20);
  });

  it.each([
    { user: "owner-user", visible: { "createdBy._id": "owner-user" } },
    { user: "admin-user", visible: {} },
  ])(
    "reads the batches $user may see after the cursor's, those created at once by `_id`",
    async ({ user, visible }) => {
      httpDoubles.batches.findOne.mockResolvedValue({
        _id: "a1b2c3d4e5",
        createdAt: CREATED_AT,
      });

      const response = await list(user, { cursor: "a1b2c3d4e5", limit: 5 });

      expect(response.status).toBe(200);
      expect(httpDoubles.batches.findOne).toHaveBeenCalledWith(
        { ...visible, _id: "a1b2c3d4e5" },
        { projection: { createdAt: 1 } }
      );
      expect(httpDoubles.batches.find).toHaveBeenCalledWith({
        ...visible,
        createdAt: { $lte: CREATED_AT },
        $or: [
          { createdAt: { $lt: CREATED_AT } },
          { _id: { $lt: "a1b2c3d4e5" } },
        ],
      });
      expect(httpDoubles.batchesCursor.sort).toHaveBeenCalledWith(NEWEST);
      expect(httpDoubles.batchesCursor.limit).toHaveBeenCalledWith(5);
    }
  );

  it("lists nothing after a cursor that names no batch the user sees", async () => {
    const response = await list("owner-user", { cursor: "a1b2c3d4e5" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
    expect(httpDoubles.batches.find).not.toHaveBeenCalled();
  });

  it.each([1, 100])("takes a limit of %i", async (limit) => {
    const response = await list("owner-user", { limit });

    expect(response.status).toBe(200);
    expect(httpDoubles.batchesCursor.limit).toHaveBeenCalledWith(limit);
  });

  it.each([
    { name: "a limit of 0", query: { limit: 0 } },
    { name: "a limit of 101", query: { limit: 101 } },
    { name: "a limit that isn't an integer", query: { limit: "1.5" } },
    { name: "a limit that isn't a number", query: { limit: "many" } },
    { name: "a cursor with a slash", query: { cursor: "a/b" } },
    { name: "a cursor that is too long", query: { cursor: "a".repeat(65) } },
  ])("answers 400 to $name", async ({ query }) => {
    const response = await list("owner-user", query);

    expect(response.status).toBe(400);
    expect(httpDoubles.batches.find).not.toHaveBeenCalled();
  });

  it("refuses an anonymous request", async () => {
    const response = await context.request.get("/api/batches");

    expect(response.status).toBe(401);
    expect(httpDoubles.batches.find).not.toHaveBeenCalled();
  });
});
