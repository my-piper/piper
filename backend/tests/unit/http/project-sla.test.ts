import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

// The slaSeconds setting (#1180): owner-user owns project-http, shared with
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

function save(body: object, user = "owner-user") {
  return context.request
    .post(SETTINGS)
    .set("user-token", userToken(user))
    .send({ group: "", ...body });
}

describe("setting the SLA", () => {
  it.each([
    { user: "member-user", slaSeconds: 120 },
    { user: "owner-user", slaSeconds: 1 },
    { user: "owner-user", slaSeconds: 86400 },
  ])("stores $slaSeconds from $user", async ({ user, slaSeconds }) => {
    const response = await save({ slaSeconds }, user);

    expect(response.status).toBe(200);
    expect(response.body.slaSeconds).toBe(slaSeconds);
    expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-http" },
      { $set: expect.objectContaining({ slaSeconds }) }
    );
  });

  it("removes it on null", async () => {
    Object.assign(scenario.project, { slaSeconds: 120 });

    const response = await save({ slaSeconds: null });

    expect(response.status).toBe(200);
    expect(response.body.slaSeconds).toBeNull();
    expect(httpDoubles.projects.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "project-http" },
      {
        $set: expect.not.objectContaining({ slaSeconds: expect.anything() }),
        $unset: { slaSeconds: "" },
      }
    );
  });

  it("keeps it when left out", async () => {
    Object.assign(scenario.project, { slaSeconds: 120 });

    const response = await save({});

    expect(response.status).toBe(200);
    expect(response.body).not.toHaveProperty("slaSeconds");
    const [, update] = httpDoubles.projects.updateOne.mock.calls[0];
    expect(update.$set).not.toHaveProperty("slaSeconds");
    expect(update).not.toHaveProperty("$unset");
  });

  it.each([
    { slaSeconds: 0 },
    { slaSeconds: -1 },
    { slaSeconds: 86401 },
    { slaSeconds: 1.5 },
    { slaSeconds: "60" },
  ])("answers 400 to $slaSeconds", async (body) => {
    const response = await save(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });
});

describe("the SLA of a locked Project", () => {
  beforeEach(() => {
    Object.assign(scenario.project, {
      lock: structuredClone(LOCK),
      slaSeconds: 120,
    });
  });

  it.each([{ slaSeconds: 300 }, { slaSeconds: null }])(
    "refuses its owner $slaSeconds",
    async (body) => {
      const response = await save(body);

      expect(response.status).toBe(403);
      expect(response.text).toContain("only an admin can change its SLA");
      expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
    }
  );

  it("lets an admin change it", async () => {
    const response = await save({ slaSeconds: 300 }, "admin-user");

    expect(response.status).toBe(200);
    expect(response.body.slaSeconds).toBe(300);
  });

  it("lets its owner save the other settings with the same SLA", async () => {
    const response = await save({ group: "Sales", slaSeconds: 120 });

    expect(response.status).toBe(200);
    expect(response.body.group).toBe("Sales");
    // not written back, so it can't undo an admin's change made meanwhile
    const [, update] = httpDoubles.projects.updateOne.mock.calls[0];
    expect(update.$set).not.toHaveProperty("slaSeconds");
  });
});
