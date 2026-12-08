import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

// The keepDeploys setting (#786): owner-user owns project-http, shared with
// "team-a" whose other member is member-user.
const SETTINGS = "/api/projects/project-http/settings";
const LOCK = {
  createdBy: { _id: "admin-user" },
  createdAt: new Date("2025-02-01T00:00:00.000Z"),
};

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
  context = await createHttpApp([
    () => import("api/projects/update-project-settings"),
  ]);
});

// four versions at owner-user/api, the newest current
function seedApi() {
  return [1, 2, 3, 4].map((day) =>
    seedVersion({
      prefix: "owner-user",
      slug: "api",
      project: { _id: "project-http" },
      deployedAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
    })
  );
}

function save(body: object, user = "owner-user") {
  return context.request
    .post(SETTINGS)
    .set("user-token", userToken(user))
    .send({ group: "", ...body });
}

describe("setting keepDeploys", () => {
  it("stores it and keeps that many versions of each address", async () => {
    const [, , third, fourth] = seedApi();

    const response = await save({ keepDeploys: 2 });

    expect(response.status).toBe(200);
    expect(response.body.keepDeploys).toBe(2);
    expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-http" },
      { $set: expect.objectContaining({ keepDeploys: 2 }) }
    );
    expect([...deployStore.stored.keys()]).toEqual([third, fourth]);
  });

  it("lets a Team member set it on a locked Project", async () => {
    Object.assign(scenario.project, { lock: structuredClone(LOCK) });
    const [, , third, fourth] = seedApi();

    const response = await save({ keepDeploys: 2 }, "member-user");

    expect(response.status).toBe(200);
    expect([...deployStore.stored.keys()]).toEqual([third, fourth]);
  });

  it("cleans up nothing when it doesn't change", async () => {
    Object.assign(scenario.project, { keepDeploys: 2 });
    const versions = seedApi();

    const response = await save({ keepDeploys: 2 });

    expect(response.status).toBe(200);
    expect([...deployStore.stored.keys()]).toEqual(versions);
  });

  it("keeps every version on null", async () => {
    Object.assign(scenario.project, { keepDeploys: 2 });
    const versions = seedApi();

    const response = await save({ keepDeploys: null });

    expect(response.status).toBe(200);
    expect(response.body.keepDeploys).toBeNull();
    expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-http" },
      expect.objectContaining({ $unset: { keepDeploys: "" } })
    );
    expect([...deployStore.stored.keys()]).toEqual(versions);
  });

  it.each([
    { keepDeploys: 1 },
    { keepDeploys: 0 },
    { keepDeploys: -3 },
    { keepDeploys: 2.5 },
    { keepDeploys: "3" },
    { keepDeploys: "" },
  ])("answers 400 to $keepDeploys", async (body) => {
    const versions = seedApi();

    const response = await save(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
    expect([...deployStore.stored.keys()]).toEqual(versions);
  });

  it("hides the Project from another user", async () => {
    const versions = seedApi();

    const response = await save({ keepDeploys: 2 }, "other-user");

    expect(response.status).toBe(404);
    expect([...deployStore.stored.keys()]).toEqual(versions);
  });
});
