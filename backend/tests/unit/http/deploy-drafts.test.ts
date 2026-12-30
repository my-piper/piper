import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import { storeTestCases, storeTestRuns } from "../../helpers/test-run-store";
import {
  HTTP_TEST_TIME,
  httpUserFixture,
  userToken,
} from "../../fixtures/http";
import { HIDDEN_STRING } from "consts/core";
import { toInstance, toPlain } from "utils/transform";
import { Environment } from "models/environment";
import { encrypt } from "packages/environment/crypt-environment";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Deploy Drafts (ADR 0021): owner-user owns the project, shared with "team-a"
// whose other member is member-user; admin-user is in no Team.
const LOCK = {
  createdBy: { _id: "admin-user" },
  createdAt: new Date("2025-02-01T00:00:00.000Z"),
};
const LOCKED_MESSAGE =
  "This project is locked: only an admin can deploy it, delete its live deploys or delete the project";
const BASE = "/api/projects/project-http/drafts";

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
    () => import("api/projects/drafts"),
    () => import("api/projects/deploys"),
  ]);
});

function locked() {
  Object.assign(scenario.project, { lock: structuredClone(LOCK) });
}

function prepare(user: string, prefix = user) {
  return context.request
    .post(BASE)
    .set("user-token", userToken(user))
    .send({ prefix, slug: "summarizer", whatIsChanged: "Shorter summaries" });
}

// publishes the Draft as the reviewer saw it, named by its `draftedAt`
function publish(user: string, prefix = "owner-user", extra: object = {}) {
  const draft = deployStore.drafts.get(`${prefix}/summarizer`);
  return context.request
    .post(`${BASE}/${prefix}/summarizer/publish`)
    .set("user-token", userToken(user))
    .send({
      draftedAt: draft && new Date(draft.draftedAt as string).toISOString(),
      ...extra,
    });
}

describe("Drafts on a locked Project", () => {
  it.each(["owner-user", "member-user"])(
    "lets %s prepare and discard a Draft in their prefix",
    async (user) => {
      locked();

      const prepared = await prepare(user);
      const stored = deployStore.drafts.size;
      const discarded = await context.request
        .delete(`${BASE}/${user}/summarizer`)
        .set("user-token", userToken(user));

      expect(prepared.status).toBe(200);
      expect(stored).toBe(1);
      expect(discarded.status).toBe(204);
      expect(deployStore.drafts.size).toBe(0);
    }
  );

  it.each(["owner-user", "member-user"])(
    "refuses %s to publish",
    async (user) => {
      locked();
      await prepare(user);

      const response = await publish(user, user);

      expect(response.status).toBe(403);
      expect(response.text).toBe(LOCKED_MESSAGE);
      expect(deployStore.drafts.size).toBe(1);
      expect(deployStore.stored.size).toBe(0);
    }
  );

  it("lets an admin publish it", async () => {
    await prepare("owner-user");
    locked();

    const response = await publish("admin-user");

    expect(response.status).toBe(204);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      deployedBy: { _id: "admin-user" },
      draftedBy: { _id: "owner-user" },
    });
    expect(deployStore.live.has("deploy:owner-user:summarizer")).toBe(true);
    expect(deployStore.drafts.size).toBe(0);
  });
});

describe("Drafts on an unlocked Project", () => {
  it("lets the owner publish their own Draft", async () => {
    await prepare("owner-user");

    const response = await publish("owner-user");

    expect(response.status).toBe(204);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      deployedBy: { _id: "owner-user" },
    });
    expect(deployStore.drafts.size).toBe(0);
  });

  it("lets a Team member discard a Draft under a teammate's prefix", async () => {
    await prepare("owner-user");

    const response = await context.request
      .delete(`${BASE}/owner-user/summarizer`)
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(204);
    expect(deployStore.drafts.size).toBe(0);
  });

  it("lets a Team member publish a Draft under a teammate's prefix", async () => {
    await prepare("owner-user");

    const response = await publish("member-user");

    expect(response.status).toBe(204);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      deployedBy: { _id: "member-user" },
      draftedBy: { _id: "owner-user" },
    });
    expect(deployStore.live.has("deploy:owner-user:summarizer")).toBe(true);
    expect(deployStore.drafts.size).toBe(0);
  });

  it("lets a Team member save the Draft the Project holds under a teammate's prefix", async () => {
    await prepare("owner-user");

    const response = await prepare("member-user", "owner-user");

    expect(response.status).toBe(200);
    expect(deployStore.drafts.get("owner-user/summarizer")).toMatchObject({
      draftedBy: { _id: "member-user" },
    });
  });

  it("keeps a stranger out of the Project's Drafts", async () => {
    await prepare("owner-user");

    const response = await context.request
      .delete(`${BASE}/owner-user/summarizer`)
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(404);
    expect(deployStore.drafts.size).toBe(1);
  });

  it("refuses a Team member a new address under a teammate's prefix", async () => {
    const response = await prepare("member-user", "owner-user");

    expect(response.status).toBe(400);
    expect(response.text).toBe(
      "Only owner-user or an admin can deploy at owner-user/summarizer"
    );
    expect(deployStore.drafts.size).toBe(0);
  });

  it("lets an admin claim a new address under any prefix", async () => {
    const response = await prepare("admin-user", "someone-else");

    expect(response.status).toBe(200);
    expect(deployStore.drafts.has("someone-else/summarizer")).toBe(true);
  });
});

describe("Drafts of a Project without access", () => {
  it.each([
    { method: "post", path: BASE },
    { method: "get", path: BASE },
    { method: "get", path: `${BASE}/owner-user/summarizer` },
    {
      method: "get",
      path: "/api/projects/project-http/draft-changes/owner-user/summarizer",
    },
    { method: "post", path: `${BASE}/owner-user/summarizer/publish` },
    { method: "delete", path: `${BASE}/owner-user/summarizer` },
  ] as const)("answers 404 to $method $path", async ({ method, path }) => {
    deployStore.drafts.set("owner-user/summarizer", {
      _id: "owner-user/summarizer",
      prefix: "owner-user",
      slug: "summarizer",
      project: { _id: "project-http" },
    });

    const response = await context.request[method](path)
      .set("user-token", userToken("other-user"))
      .send({ prefix: "other-user", slug: "summarizer" });

    expect(response.status).toBe(404);
    expect(deployStore.drafts.size).toBe(1);
    expect(deployStore.stored.size).toBe(0);
  });
});

describe("The changes of a Draft", () => {
  it("are sent to a Team member, without the owner of the Project", async () => {
    await prepare("owner-user");
    await publish("owner-user");
    await prepare("owner-user");

    const response = await context.request
      .get("/api/projects/project-http/draft-changes/owner-user/summarizer")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      draft: { slug: "summarizer", project: { _id: "project-http" } },
      current: { version: 1 },
      pipeline: { changed: false },
      layoutOnly: false,
    });
    expect(response.body.draft.project).not.toHaveProperty("createdBy");
  });
});

describe("Listing Drafts", () => {
  it("tells a Project's Drafts that would replace a Deploy", async () => {
    await prepare("owner-user");
    await publish("owner-user");
    await prepare("owner-user");
    await prepare("member-user");

    const response = await context.request
      .get(BASE)
      .set("user-token", userToken("owner-user"));

    expect(
      Object.fromEntries(
        response.body.map(({ prefix, deployed }) => [prefix, deployed])
      )
    ).toEqual({ "owner-user": true, "member-user": false });
  });

  it("refuses a user who isn't an admin the list of every Draft", async () => {
    const response = await context.request
      .get("/api/projects/drafts")
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(400);
    expect(response.text).toBe("You aren't admin");
  });

  it("lets an admin list every Draft with the names of its authors", async () => {
    await prepare("owner-user");
    httpDoubles.users.find.mockImplementation(() => ({
      toArray: async () => [{ _id: "owner-user", name: "Olga Owner" }],
    }));

    const response = await context.request
      .get("/api/projects/drafts")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(response.body[0]).toMatchObject({
      slug: "summarizer",
      draftedBy: { _id: "owner-user", name: "Olga Owner" },
    });
    expect(response.body[0].pipeline).toBeUndefined();
  });
});

// a stored Draft of project-http, drafted on the day (UTC midnight)
function seedDraft(_id: string, day: number, project = "project-http") {
  const [prefix, slug] = _id.split("/");
  deployStore.drafts.set(_id, {
    _id,
    prefix,
    slug,
    whatIsChanged: "Shorter summaries",
    draftedBy: { _id: "owner-user" },
    draftedAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
    project: { _id: project, title: "Project" },
    pipeline: { nodes: {} },
  });
}

describe("Paging every Draft", () => {
  function list(query: Record<string, string | number> = {}) {
    return context.request
      .get("/api/projects/drafts")
      .query(query)
      .set("user-token", userToken("admin-user"));
  }

  it("lists 20 Drafts by default, newest drafted first", async () => {
    for (let day = 1; day <= 21; day += 1) {
      seedDraft(`owner-user/draft-${day}`, day);
    }

    const response = await list();

    expect(response.status).toBe(200);
    expect(response.body.map(({ slug }) => slug)).toEqual(
      Array.from({ length: 20 }, (_, index) => `draft-${21 - index}`)
    );
  });

  it("pages by the `_id` of the last Draft of the page before", async () => {
    for (let day = 1; day <= 5; day += 1) {
      seedDraft(`owner-user/draft-${day}`, day, `project-${day % 2}`);
    }

    const first = await list({ limit: 2 });
    const second = await list({ limit: 2, cursor: first.body[1]._id });
    const last = await list({ limit: 2, cursor: second.body[1]._id });

    expect(first.body.map(({ slug }) => slug)).toEqual(["draft-5", "draft-4"]);
    expect(second.body.map(({ slug }) => slug)).toEqual(["draft-3", "draft-2"]);
    expect(last.body.map(({ slug }) => slug)).toEqual(["draft-1"]);
  });

  it("splits Drafts drafted at once by `_id`, from the greatest", async () => {
    for (const _id of ["b/same", "d/same", "a/same", "c/same"]) {
      seedDraft(_id, 1);
    }

    const first = await list({ limit: 2 });
    const second = await list({ limit: 2, cursor: first.body[1]._id });

    expect(first.body.map(({ _id }) => _id)).toEqual(["d/same", "c/same"]);
    expect(second.body.map(({ _id }) => _id)).toEqual(["b/same", "a/same"]);
  });

  it("lists nothing after a cursor that names no Draft", async () => {
    seedDraft("owner-user/summarizer", 1);

    const response = await list({ cursor: "owner-user/gone" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it.each([1, 100])("takes a limit of %i", async (limit) => {
    seedDraft("owner-user/summarizer", 1);

    const response = await list({ limit });

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
  });

  it.each([
    { name: "a limit of 0", query: { limit: 0 } },
    { name: "a limit of 101", query: { limit: 101 } },
    { name: "a limit that isn't an integer", query: { limit: "1.5" } },
    { name: "a limit that isn't a number", query: { limit: "many" } },
    { name: "a cursor with two slashes", query: { cursor: "a/b/c" } },
    { name: "a cursor with a space", query: { cursor: "a b" } },
  ])("answers 400 to $name", async ({ query }) => {
    const response = await list(query);

    expect(response.status).toBe(400);
  });

  it("lists every Draft of one Project unpaged, newest first", async () => {
    for (let day = 1; day <= 25; day += 1) {
      seedDraft(`owner-user/draft-${day}`, day);
    }
    seedDraft("other-user/summarizer", 30, "project-2");

    const response = await context.request
      .get(BASE)
      .query({ limit: 2 })
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(response.body.map(({ slug }) => slug)).toEqual(
      Array.from({ length: 25 }, (_, index) => `draft-${25 - index}`)
    );
    expect(response.body[0].pipeline).toBeUndefined();
  });
});

describe("Reading a Draft", () => {
  it("hides Secret Variables", async () => {
    const environment = toInstance(
      { variables: { API_KEY: "secret", MODE: "fast" }, visible: ["MODE"] },
      Environment
    );
    encrypt(environment);
    Object.assign(scenario.project, { environment: toPlain(environment) });
    await prepare("owner-user");

    const response = await context.request
      .get(`${BASE}/owner-user/summarizer`)
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(response.body.environment.variables).toEqual({
      API_KEY: HIDDEN_STRING,
      MODE: "fast",
    });
    expect(response.body.project).toEqual({
      _id: "project-http",
      title: "Contract project",
    });
  });
});

describe("The Test Runs of a Draft", () => {
  // runs of the Draft, of the canvas and of a teammate's Draft
  function seedRuns() {
    const run = (_id: string, target: string, status = "passed") => ({
      _id,
      project: "project-http",
      target,
      status,
      results: [],
    });
    return storeTestRuns(
      httpDoubles.testRuns,
      run("ended", "draft:owner-user/summarizer"),
      run("running", "draft:owner-user/summarizer", "running"),
      run("canvas", "canvas"),
      run("teammate", "draft:member-user/summarizer")
    );
  }

  function discard() {
    return context.request
      .delete(`${BASE}/owner-user/summarizer`)
      .set("user-token", userToken("owner-user"));
  }

  it.each([
    { action: "discarding", send: () => discard() },
    { action: "publishing", send: () => publish("owner-user") },
  ])("are deleted by $action it", async ({ send }) => {
    await prepare("owner-user");
    const runs = seedRuns();

    const response = await send();

    expect(response.status).toBe(204);
    expect([...runs.keys()]).toEqual(["canvas", "teammate"]);
  });

  it("are kept when the publish finds the Draft saved again", async () => {
    await prepare("owner-user");
    const runs = seedRuns();
    vi.spyOn(deployStore, "markProject").mockImplementationOnce(async () => {
      Object.assign(deployStore.drafts.get("owner-user/summarizer"), {
        draftedAt: "2030-01-01T00:00:00.000Z",
      });
    });

    const response = await publish("owner-user");

    expect(response.status).toBe(204);
    expect(deployStore.drafts.size).toBe(1);
    expect([...runs.keys()]).toEqual([
      "ended",
      "running",
      "canvas",
      "teammate",
    ]);
  });

  it("are kept when the publish is refused", async () => {
    await prepare("owner-user");
    locked();
    const runs = seedRuns();

    const response = await publish("owner-user");

    expect(response.status).toBe(403);
    expect(runs.size).toBe(4);
  });
});

describe("The publish gate", () => {
  const STARTED = new Date("2026-01-02T04:00:00.000Z");
  const PASSED = { status: "passed", results: ["passed", "passed"] };
  const FAILED = { status: "failed", results: ["passed", "failed"] };
  const SUMMARY = { ranAt: STARTED.toISOString(), passed: 1, total: 2 };

  // one Test Case, saved before every run
  beforeEach(() => {
    storeTestCases(httpDoubles.testCases.countDocuments, {
      project: "project-http",
      updatedAt: HTTP_TEST_TIME,
    });
  });

  // a full run of the Draft as prepared, with one case per status
  function seedRun({ status, results }: { status: string; results: string[] }) {
    return storeTestRuns(httpDoubles.testRuns, {
      _id: "01J00000000000000000000RUN",
      project: "project-http",
      target: "draft:owner-user/summarizer",
      full: true,
      status,
      startedAt: STARTED,
      draft: {
        prefix: "owner-user",
        slug: "summarizer",
        draftedAt: HTTP_TEST_TIME,
      },
      results: results.map((result, index) => ({
        case: `case-${index + 1}`,
        name: `Case ${index + 1}`,
        status: result,
      })),
    });
  }

  function versions() {
    return context.request
      .get("/api/projects/project-http/deploys")
      .set("user-token", userToken("owner-user"));
  }

  it("publishes a Draft whose tests passed and keeps the counts on the version", async () => {
    await prepare("owner-user");
    seedRun(PASSED);

    const response = await publish("owner-user");
    const listed = await versions();

    const tests = { status: "passed", passed: 2, total: 2 };
    expect(response.status).toBe(204);
    expect(deployStore.currentAt("owner-user/summarizer")?.tests).toEqual({
      ...tests,
      ranAt: STARTED,
    });
    expect(listed.body[0].tests).toEqual({
      ...tests,
      ranAt: STARTED.toISOString(),
    });
    expect(deployStore.drafts.size).toBe(0);
  });

  it("refuses a Draft whose tests failed, writing nothing", async () => {
    await prepare("owner-user");
    const runs = seedRun(FAILED);

    const response = await publish("owner-user");

    expect(response.status).toBe(400);
    expect(response.text).toBe(
      "1 test case failed: a draft is published once the project's tests passed on it"
    );
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.live.size).toBe(0);
    expect(deployStore.drafts.size).toBe(1);
    expect(runs.size).toBe(1);
  });

  it("refuses an admin too without an override", async () => {
    await prepare("owner-user");

    const response = await publish("admin-user");

    expect(response.status).toBe(400);
    expect(response.text).toBe(
      "The tests were not run on this draft: a draft is published once the project's tests passed on it"
    );
    expect(deployStore.stored.size).toBe(0);
  });

  it("lets an admin override a failed run and records it on the version", async () => {
    await prepare("owner-user");
    const runs = seedRun(FAILED);

    const response = await publish("admin-user", "owner-user", {
      override: true,
    });

    expect(response.status).toBe(204);
    expect(deployStore.currentAt("owner-user/summarizer")).toMatchObject({
      deployedBy: { _id: "admin-user" },
      tests: { status: "failed", ...SUMMARY, ranAt: STARTED, override: true },
    });
    expect(deployStore.drafts.size).toBe(0);
    expect(runs.size).toBe(0);
  });

  it("records an override of tests never run without counts", async () => {
    await prepare("owner-user");

    const response = await publish("admin-user", "owner-user", {
      override: true,
    });

    expect(response.status).toBe(204);
    expect(deployStore.currentAt("owner-user/summarizer")?.tests).toEqual({
      status: "not-run",
      override: true,
    });
  });

  it.each(["owner-user", "member-user"])(
    "refuses %s an override",
    async (user) => {
      await prepare("owner-user");
      seedRun(FAILED);

      const response = await publish(user, "owner-user", { override: true });

      expect(response.status).toBe(400);
      expect(response.text).toBe("You aren't admin");
      expect(deployStore.stored.size).toBe(0);
      expect(deployStore.drafts.size).toBe(1);
    }
  );

  it.each([{ override: "true" }, { override: 1 }, { override: false }])(
    "takes override $override as none",
    async ({ override }) => {
      await prepare("owner-user");
      seedRun(FAILED);

      const response = await publish("admin-user", "owner-user", { override });

      expect(response.status).toBe(400);
      expect(response.text).toContain("1 test case failed");
      expect(deployStore.stored.size).toBe(0);
      expect(deployStore.drafts.size).toBe(1);
    }
  );

  it("publishes a Draft of a Project without Test Cases, with no tests", async () => {
    storeTestCases(httpDoubles.testCases.countDocuments);
    await prepare("owner-user");

    const response = await publish("owner-user");

    expect(response.status).toBe(204);
    expect(deployStore.currentAt("owner-user/summarizer")).not.toHaveProperty(
      "tests"
    );
  });

  it.each([
    { name: "the list of its Project", path: BASE },
    { name: "the list of every Draft", path: "/api/projects/drafts" },
  ])("tells the test state in $name", async ({ path }) => {
    await prepare("owner-user");
    seedRun(FAILED);

    const response = await context.request
      .get(path)
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body[0].tests).toEqual({
      status: "failed",
      reason: "1 test case failed",
      run: "01J00000000000000000000RUN",
      ...SUMMARY,
      failed: ["Case 2"],
    });
  });

  it("tells the test state of a Draft read alone", async () => {
    await prepare("owner-user");
    seedRun(PASSED);

    const response = await context.request
      .get(`${BASE}/owner-user/summarizer`)
      .set("user-token", userToken("owner-user"));

    expect(response.status).toBe(200);
    expect(response.body.tests).toMatchObject({
      status: "passed",
      passed: 2,
      total: 2,
    });
  });

  it("tells no test state for a Project without Test Cases", async () => {
    storeTestCases(httpDoubles.testCases.countDocuments);
    await prepare("owner-user");

    const response = await context.request
      .get(BASE)
      .set("user-token", userToken("owner-user"));

    expect(response.body[0]).not.toHaveProperty("tests");
  });
});
