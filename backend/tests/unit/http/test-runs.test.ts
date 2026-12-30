import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import { storeTestRuns } from "../../helpers/test-run-store";
import {
  HTTP_TEST_TIME,
  httpUserFixture,
  userToken,
} from "../../fixtures/http";
import { launchRequestFixture, pipelineFixture } from "../../fixtures/pipeline";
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
  deployStore.clear();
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

  it.each([
    { user: "owner-user", locked: false },
    { user: "member-user", locked: false },
    { user: "admin-user", locked: false },
    // the lock keeps non-admins from changing the cases, not from running them
    { user: "owner-user", locked: true },
    { user: "member-user", locked: true },
  ])(
    "lets $user start and stop them (locked project: $locked)",
    async ({ user, locked }) => {
      shareWithTeam();
      if (locked) {
        Object.assign(scenario.project, {
          lock: { createdBy: { _id: "admin-user" }, createdAt: new Date() },
        });
      }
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

describe("a Test Run of a Draft", () => {
  const DRAFT_ID = "owner-user/summarizer";

  function seedDraft(project = "project-http") {
    deployStore.drafts.set(DRAFT_ID, {
      _id: DRAFT_ID,
      prefix: "owner-user",
      slug: "summarizer",
      draftedAt: "2025-03-01T00:00:00.000Z",
      strictInputs: true,
      pipeline: pipelineFixture(),
      launchRequest: {
        ...launchRequestFixture(),
        inputs: { text: "frozen" },
      },
      project: { _id: project, title: "Contract project" },
    });
  }

  it("launches the Draft from the web app without naming a Deploy", async () => {
    seedDraft();
    hasCases(storedCase());

    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send({ draft: DRAFT_ID });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      target: `draft:${DRAFT_ID}`,
      draft: {
        prefix: "owner-user",
        slug: "summarizer",
        draftedAt: "2025-03-01T00:00:00.000Z",
      },
      status: "running",
    });
    const [launch] = httpDoubles.launches.insertOne.mock.calls[0];
    expect(launch).toMatchObject({
      _id: "http-generated-id",
      calledVia: "test",
      launchedBy: { _id: "owner-user" },
      launchRequest: { inputs: { enabled: false, text: "frozen" } },
    });
    expect(launch).not.toHaveProperty("deploy");
  });

  it.each([
    { body: { draft: DRAFT_ID }, status: 400 },
    { body: {}, status: 200 },
  ])(
    "answers $status to an API Token starting $body",
    async ({ body, status }) => {
      seedDraft();
      hasCases(storedCase());
      const token = scenario.issueApiToken("owner-user");

      const response = await context.request
        .post(URL)
        .set("api-token", token)
        .send(body);

      expect(response.status).toBe(status);
    }
  );

  it("tells an API Token that a Draft is tested in Piper only", async () => {
    seedDraft();
    hasCases(storedCase());
    const token = scenario.issueApiToken("owner-user");

    const response = await context.request
      .post(URL)
      .set("api-token", token)
      .send({ draft: DRAFT_ID });

    expect(response.text).toBe("A Draft can only be tested in Piper");
    expectNoWrite();
  });

  it.each([
    { kind: "an unknown Draft", draft: "owner-user/gone", status: 404 },
    { kind: "a malformed id", draft: "a/b/c", status: 404 },
    { kind: "another Project's Draft", draft: DRAFT_ID, status: 404 },
    { kind: "a too long id", draft: "a".repeat(301), status: 400 },
  ])("answers $status for $kind", async ({ draft, status }) => {
    seedDraft("project-2");
    hasCases(storedCase());

    const response = await context.request
      .post(URL)
      .set("user-token", userToken())
      .send({ draft });

    expect(response.status).toBe(status);
    expectNoWrite();
  });

  it("lists the runs of the named target", async () => {
    seed(
      storedRun(),
      storedRun({ _id: "draft-run", target: `draft:${DRAFT_ID}` })
    );

    const response = await context.request
      .get(URL)
      .query({ target: `draft:${DRAFT_ID}` })
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.map(({ _id }) => _id)).toEqual(["draft-run"]);
  });

  it("rejects a too long target with 400", async () => {
    const response = await context.request
      .get(URL)
      .query({ target: "a".repeat(301) })
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.testRuns.find).not.toHaveBeenCalled();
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
