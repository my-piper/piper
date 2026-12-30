import { httpDoubles, liveState } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { launchFixture } from "../../fixtures/launch";
import { beforeEach, describe, expect, it } from "vitest";

const URL = "/api/launches/launch-test/test-case";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

function storeLaunch(changes: object = {}) {
  httpDoubles.launches.findOne.mockResolvedValue({
    _id: "launch-test",
    launchedBy: { _id: "owner-user" },
    project: { _id: "project-http" },
    status: "done",
    launchRequest: { inputs: { enabled: false, count: 0, text: "" } },
    ...changes,
  });
}

beforeEach(async () => {
  scenario = httpScenario();
  storeLaunch();
  const launch = launchFixture();
  await liveState.create(launch, []);
  await liveState.nodeCompleted(
    launch,
    "echo_node",
    { processed: true, pipelineOutputs: { result: '{"a":1}' } },
    null
  );
  context = await createHttpApp([
    () => import("api/launches/test-case"),
    () => import("api/projects/test-cases"),
  ]);
});

describe("drafting a Test Case from a Launch", () => {
  it("answers the Project, inputs and Checks and stores nothing", async () => {
    const response = await context.request
      .get(URL)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      project: "project-http",
      inputs: { enabled: false, count: 0 },
      checks: [{ output: "result", kind: "equals", expected: '{"a":1}' }],
    });
    expect(httpDoubles.testCases.insertOne).not.toHaveBeenCalled();
  });

  it("answers a draft that can be saved as a case", async () => {
    const { body } = await context.request
      .get(URL)
      .set("user-token", userToken());

    const response = await context.request
      .post(`/api/projects/${body.project}/test-cases`)
      .set("user-token", userToken())
      .send({ name: "From a launch", ...body });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      inputs: body.inputs,
      checks: body.checks,
    });
  });

  it.each([
    {
      kind: "of no Project",
      changes: { project: undefined },
      message: "This launch belongs to no project",
    },
    {
      kind: "still running",
      changes: { status: undefined },
      message: "This launch is still running",
    },
  ])("rejects a Launch $kind with 400", async ({ changes, message }) => {
    storeLaunch(changes);

    const response = await context.request
      .get(URL)
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(response.text).toBe(message);
  });

  it("requires a login", async () => {
    const response = await context.request.get(URL);

    expect(response.status).toBe(401);
  });

  it("answers 404 for a missing Launch", async () => {
    httpDoubles.launches.findOne.mockResolvedValue(null);

    const response = await context.request
      .get(URL)
      .set("user-token", userToken());

    expect(response.status).toBe(404);
  });

  it.each([
    { user: "other-user", status: 404 },
    { user: "viewer-user", status: 403 },
    { user: "admin-user", status: 200 },
  ])("answers $status to $user", async ({ user, status }) => {
    scenario.users.set("viewer-user", httpUserFixture("viewer-user"));
    Object.assign(scenario.project, { team: { _id: "team-a" } });
    httpDoubles.teams.findOne.mockImplementation(async (query) =>
      query.viewers === "viewer-user" ? { _id: "team-a" } : null
    );

    const response = await context.request
      .get(URL)
      .set("user-token", userToken(user));

    expect(response.status).toBe(status);
  });

  it.each([
    { user: "owner-user", status: 403 },
    { user: "admin-user", status: 200 },
  ])("answers $status to $user on a locked Project", async ({ user, status }) => {
    Object.assign(scenario.project, {
      lock: { createdBy: { _id: "admin-user" }, createdAt: new Date() },
    });

    const response = await context.request
      .get(URL)
      .set("user-token", userToken(user));

    expect(response.status).toBe(status);
    if (status === 403) {
      expect(response.text).toBe(
        "This project is locked: only an admin can change its tests"
      );
    }
  });
});
