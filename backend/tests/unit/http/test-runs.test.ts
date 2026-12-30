import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { storeTestRuns } from "../../helpers/test-run-store";
import {
  HTTP_TEST_TIME,
  httpUserFixture,
  userToken,
} from "../../fixtures/http";
import { beforeEach, describe, expect, it } from "vitest";

// The project's pipeline (fixtures/pipeline) has a required boolean "enabled"
// and a json output "result".
const URL = "/api/projects/project-http/test-runs";
const RUN_ID = "01J00000000000000000000RUN";
const CASE_ID = "01J00000000000000000000001";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  context = await createHttpApp([() => import("api/projects/test-runs")]);
});

function storedCase() {
  return {
    _id: CASE_ID,
    project: "project-http",
    name: "Happy path",
    inputs: { enabled: false },
    checks: [{ output: "result", kind: "produced" }],
  };
}

function storedRun(changes: object = {}) {
  return {
    _id: RUN_ID,
    project: "project-http",
    target: "canvas",
    full: true,
    status: "running",
    startedAt: new Date("2025-03-01T00:00:00.000Z"),
    startedBy: { _id: "owner-user" },
    results: [
      {
        case: CASE_ID,
        name: "Happy path",
        launch: "launch-open",
        status: "running",
      },
    ],
    ...changes,
  };
}

function seed(...runs: object[]) {
  return storeTestRuns(httpDoubles.testRuns, ...runs);
}

function hasCases(...cases: object[]) {
  httpDoubles.testCasesCursor.toArray.mockResolvedValue(cases);
}

/** Shares the project with a Team that has a member and a viewer. */
function shareWithTeam() {
  const roles = { members: "member-user", viewers: "viewer-user" };
  scenario.users.set("member-user", httpUserFixture("member-user"));
  scenario.users.set("viewer-user", httpUserFixture("viewer-user"));
  Object.assign(scenario.project, { team: { _id: "team-a" } });
  httpDoubles.teams.findOne.mockImplementation(async (query) =>
    Object.entries(roles).some(([role, user]) => query[role] === user)
      ? { _id: "team-a" }
      : null
  );
}

const READS = [
  { method: "get", path: URL },
  { method: "get", path: `${URL}/${RUN_ID}` },
] as const;

const WRITES = [
  { method: "post", path: URL },
  { method: "post", path: `${URL}/${RUN_ID}/stop` },
] as const;

function expectNoWrite() {
  expect(httpDoubles.testRuns.insertOne).not.toHaveBeenCalled();
  expect(httpDoubles.testRuns.findOneAndUpdate).not.toHaveBeenCalled();
  expect(httpDoubles.launches.insertOne).not.toHaveBeenCalled();
}

describe("access to Test Runs", () => {
  it.each(["owner-user", "member-user", "viewer-user", "admin-user"])(
    "lets %s read them",
    async (user) => {
      shareWithTeam();
      seed(storedRun());

      const list = await context.request
        .get(URL)
        .set("user-token", userToken(user));
      const one = await context.request
        .get(`${URL}/${RUN_ID}`)
        .set("user-token", userToken(user));

      expect(list.status).toBe(200);
      expect(one.status).toBe(200);
    }
  );

  it.each(["owner-user", "member-user", "admin-user"])(
    "lets %s start and stop them",
    async (user) => {
      shareWithTeam();
      seed();
      hasCases(storedCase());

      const started = await context.request
        .post(URL)
        .set("user-token", userToken(user));
      const stopped = await context.request
        .post(`${URL}/${started.body._id}/stop`)
        .set("user-token", userToken(user));

      expect(started.status).toBe(200);
      expect(stopped.status).toBe(200);
      expect(stopped.body.status).toBe("stopped");
    }
  );

  it.each(WRITES)(
    "refuses $method $path to a Team viewer",
    async ({ method, path }) => {
      shareWithTeam();
      hasCases(storedCase());

      const response = await context.request[method](path).set(
        "user-token",
        userToken("viewer-user")
      );

      expect(response.status).toBe(403);
      expectNoWrite();
    }
  );

  it.each([...READS, ...WRITES])(
    "hides the project from another user on $method $path",
    async ({ method, path }) => {
      const response = await context.request[method](path).set(
        "user-token",
        userToken("other-user")
      );

      expect(response.status).toBe(404);
      expect(httpDoubles.testRuns.find).not.toHaveBeenCalled();
      expect(httpDoubles.testRuns.findOne).not.toHaveBeenCalled();
      expectNoWrite();
    }
  );

  it.each([...READS, ...WRITES])(
    "requires a login on $method $path",
    async ({ method, path }) => {
      const response = await context.request[method](path);

      expect(response.status).toBe(401);
      expectNoWrite();
    }
  );
});

describe("reading Test Runs", () => {
  it("lists the runs of the project", async () => {
    seed(storedRun(), storedRun({ _id: "other-run", project: "other" }));

    const response = await context.request
      .get(URL)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { ...storedRun(), startedAt: "2025-03-01T00:00:00.000Z" },
    ]);
  });

  it("pages by the cursor with the asked size", async () => {
    seed(
      ...["1", "2", "3"].map((n) =>
        storedRun({ _id: `${n}`.padStart(26, "0"), status: "passed" })
      )
    );

    const response = await context.request
      .get(`${URL}?cursor=${"3".padStart(26, "0")}&limit=1`)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.map(({ _id }) => _id)).toEqual([
      "2".padStart(26, "0"),
    ]);
  });

  it.each(["limit=0", "limit=101", "limit=1.5", "limit=ten", "cursor=short"])(
    "rejects %s with 400",
    async (query) => {
      const response = await context.request
        .get(`${URL}?${query}`)
        .set("user-token", userToken());

      expect(response.status).toBe(400);
      expect(httpDoubles.testRuns.find).not.toHaveBeenCalled();
    }
  );

  it.each([
    { kind: "a missing run", runs: [] as object[] },
    {
      kind: "a run of another project",
      runs: [storedRun({ project: "other" })],
    },
  ])("answers 404 for $kind", async ({ runs }) => {
    seed(...runs);

    const response = await context.request
      .get(`${URL}/${RUN_ID}`)
      .set("user-token", userToken());

    expect(response.status).toBe(404);
  });
});

describe("starting a Test Run", () => {
  it("launches each case as a test and returns the run", async () => {
    hasCases(storedCase());

    const response = await context.request
      .post(URL)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      project: "project-http",
      target: "canvas",
      full: true,
      status: "running",
      startedAt: HTTP_TEST_TIME.toISOString(),
      startedBy: { _id: "owner-user" },
      results: [
        { case: CASE_ID, status: "running", launch: "http-generated-id" },
      ],
    });
    // kept for judging the Checks, not part of the answer
    expect(response.body).not.toHaveProperty("outputTypes");
    expect(httpDoubles.launches.insertOne).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        _id: "http-generated-id",
        calledVia: "test",
      })
    );
  });

  it("runs the named case as a partial run", async () => {
    hasCases(storedCase());

    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send({ case: CASE_ID });

    expect(response.status).toBe(200);
    expect(response.body.full).toBe(false);
  });

  it.each([
    { body: { case: "short" } },
    { body: { case: { $ne: null } } },
    { body: { case: [CASE_ID, "short"] } },
  ])("rejects $body with 400", async ({ body }) => {
    hasCases(storedCase());

    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send(body);

    expect(response.status).toBe(400);
    expectNoWrite();
  });

  it.each([
    { kind: "an unknown case", body: { case: CASE_ID }, status: 404 },
    { kind: "a project without cases", body: {}, status: 400 },
  ])("answers $status for $kind", async ({ body, status }) => {
    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send(body);

    expect(response.status).toBe(status);
    expectNoWrite();
  });

  it("answers 409 while a run is in progress", async () => {
    seed(storedRun());
    hasCases(storedCase());

    const response = await context.request
      .post(URL)
      .set("user-token", userToken());

    expect(response.status).toBe(409);
    expect(httpDoubles.launches.insertOne).not.toHaveBeenCalled();
  });
});

describe("stopping a Test Run", () => {
  it("stops the run and interrupts its open launch", async () => {
    seed(storedRun());

    const response = await context.request
      .post(`${URL}/${RUN_ID}/stop`)
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "stopped",
      finishedAt: HTTP_TEST_TIME.toISOString(),
      results: [{ status: "stopped" }],
    });
    expect(httpDoubles.plans.interrupted).toHaveBeenCalledExactlyOnceWith({
      launch: "launch-open",
    });
  });

  it("answers 404 for an unknown run", async () => {
    const response = await context.request
      .post(`${URL}/${RUN_ID}/stop`)
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(httpDoubles.plans.interrupted).not.toHaveBeenCalled();
  });
});
