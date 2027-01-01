import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import { userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

// The numbers of the main menu (#1135).
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  deployStore.clear();
  httpDoubles.projects.countDocuments.mockResolvedValue(7);
  for (const _id of ["owner-user/one", "owner-user/two"]) {
    deployStore.drafts.set(_id, { _id });
  }
  context = await createHttpApp([() => import("api/me/get-counts")]);
});

function counts(user: string) {
  return context.request
    .get("/api/me/counts")
    .set("user-token", userToken(user));
}

describe("menu counts", () => {
  it("counts the unarchived Projects a user may open, without the Drafts", async () => {
    const response = await counts("owner-user");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ projects: 7 });
    expect(httpDoubles.projects.countDocuments).toHaveBeenCalledExactlyOnceWith(
      {
        archive: null,
        $or: [
          { "createdBy._id": "owner-user" },
          { "team._id": { $in: expect.any(Array) } },
        ],
      }
    );
  });

  it("adds every Draft awaiting publish for an admin", async () => {
    const response = await counts("admin-user");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ projects: 7, drafts: 2 });
  });

  it("rejects anonymous requests", async () => {
    const response = await context.request.get("/api/me/counts");

    expect(response.status).toBe(401);
    expect(response.text).toBe("You aren't logged");
  });
});
