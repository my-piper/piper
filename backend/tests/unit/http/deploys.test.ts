import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { httpDoubles } from "../../helpers/http-boundaries";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { launchRequestFixture, pipelineFixture } from "../../fixtures/pipeline";
import { HIDDEN_STRING } from "consts/core";
import { toInstance, toPlain } from "utils/transform";
import { Environment } from "models/environment";
import { encrypt } from "packages/environment/crypt-environment";
import { beforeEach, describe, expect, it } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;
let scenario: ReturnType<typeof httpScenario>;

beforeEach(async () => {
  scenario = httpScenario();
  deployStore.clear();
  scenario.users.set("member-user", httpUserFixture("member-user"));
  httpDoubles.teams.findOne.mockImplementation(async ({ _id, members }) =>
    _id === "team-a" && ["owner-user", "member-user"].includes(members)
      ? { _id }
      : null
  );
  context = await createHttpApp([
    () => import("api/me/list-deploys"),
    () => import("api/deploys/get-deploy-sockets"),
    () => import("api/projects/deploy-project"),
    () => import("api/deploys/launch-deploy"),
    () => import("api/deploys/get-deploy"),
    () => import("api/projects/deploys/list"),
  ]);
});

function deployFixture(changes: object = {}) {
  return {
    _id: "owner-user/summarizer",
    prefix: "owner-user",
    slug: "summarizer",
    deployedAt: "2025-06-01T00:00:00.000Z",
    project: {
      _id: "project-http",
      title: "Summarizer",
      createdBy: { _id: "owner-user" },
    },
    pipeline: pipelineFixture(),
    ...changes,
  };
}

describe("Deploys a user can run from a Node", () => {
  it("lists the user's Deploys that have pipeline outputs fed by a flow", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-http" },
    ]);
    seedVersion(deployFixture());
    seedVersion(
      deployFixture({
        slug: "no_outputs",
        pipeline: { ...pipelineFixture(), outputs: {} },
      })
    );
    seedVersion(
      deployFixture({
        slug: "unfed_outputs",
        pipeline: {
          ...pipelineFixture(),
          outputs: { unused: { type: "string" } },
        },
      })
    );

    const response = await context.request
      .get("/api/me/deploys")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        prefix: "owner-user",
        slug: "summarizer",
        title: "Summarizer",
        deployedAt: "2025-06-01T00:00:00.000Z",
      },
    ]);
  });

  it("lists a teammate's Deploy of a shared Project for a Team member", async () => {
    Object.assign(scenario.project, { team: { _id: "team-a" } });
    httpDoubles.teamsCursor.toArray.mockResolvedValue([{ _id: "team-a" }]);
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-http" },
    ]);
    seedVersion(deployFixture());

    const response = await context.request
      .get("/api/me/deploys")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        prefix: "owner-user",
        slug: "summarizer",
        title: "Summarizer",
        deployedAt: "2025-06-01T00:00:00.000Z",
      },
    ]);
    expect(httpDoubles.projects.find).toHaveBeenCalledWith(
      {
        $or: [
          { "createdBy._id": "member-user" },
          { "team._id": { $in: ["team-a"] } },
        ],
      },
      { projection: { _id: 1 } }
    );
  });

  it("lists the Deploys under the user's prefix of a Project they cannot open", async () => {
    seedVersion(
      deployFixture({
        prefix: "member-user",
        project: { _id: "project-other", title: "Mine" },
      })
    );
    seedVersion(
      deployFixture({
        prefix: "owner-user",
        project: { _id: "project-other", title: "Theirs" },
      })
    );

    const response = await context.request
      .get("/api/me/deploys")
      .set("user-token", userToken("member-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        prefix: "member-user",
        slug: "summarizer",
        title: "Mine",
        deployedAt: "2025-06-01T00:00:00.000Z",
      },
    ]);
  });

  it("lists every Deploy for an admin", async () => {
    seedVersion(deployFixture());
    seedVersion(
      deployFixture({
        prefix: "other-user",
        project: { _id: "project-other", title: "Other" },
      })
    );

    const response = await context.request
      .get("/api/me/deploys")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(
      response.body.map(({ prefix }: { prefix: string }) => prefix).sort()
    ).toEqual(["other-user", "owner-user"]);
    expect(httpDoubles.projects.find).not.toHaveBeenCalled();
  });

  it("rejects an anonymous request", async () => {
    const response = await context.request.get("/api/me/deploys");

    expect(response.status).toBe(401);
  });
});

describe("Sockets of a Deploy", () => {
  it("returns the pipeline inputs and outputs as Node inputs and outputs", async () => {
    deployStore.live.set(
      "deploy:owner-user:summarizer",
      JSON.stringify(deployFixture())
    );

    const response = await context.request
      .get("/api/deploys/owner-user/summarizer/sockets")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      prefix: "owner-user",
      slug: "summarizer",
      title: "Summarizer",
      deployedAt: "2025-06-01T00:00:00.000Z",
      inputs: {
        enabled: {
          type: "boolean",
          title: "enabled",
          required: true,
          default: true,
        },
        count: { type: "integer", title: "count", default: 5 },
        text: { type: "string", title: "text", default: "default text" },
      },
      outputs: { result: { type: "json", title: "result" } },
    });
  });

  it("returns an unprefixed Deploy", async () => {
    deployStore.live.set(
      "deploy:summarizer",
      JSON.stringify(deployFixture({ prefix: undefined }))
    );

    const response = await context.request
      .get("/api/deploys/summarizer/sockets")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body.slug).toBe("summarizer");
  });

  it("answers 404 for a missing Deploy", async () => {
    const response = await context.request
      .get("/api/deploys/owner-user/missing/sockets")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(response.text).toContain("Deploy missing is not found");
  });

  it("rejects an anonymous request", async () => {
    const response = await context.request.get(
      "/api/deploys/owner-user/summarizer/sockets"
    );

    expect(response.status).toBe(401);
  });
});

const FIRST = { slug: "notes", whatIsChanged: "First version of the API" };

describe("Deploying a Project", () => {
  it("writes the Deploy stored at exactly its prefix and slug", async () => {
    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken())
      .send({ prefix: "owner-user", ...FIRST });

    expect(response.status).toBe(204);
    expect(deployStore.versionsAt("owner-user/notes")).toHaveLength(1);
    expect(deployStore.currentAt("owner-user/notes")).toMatchObject({
      version: 1,
      prefix: "owner-user",
      slug: "notes",
      project: {
        _id: "project-http",
        title: expect.any(String),
        createdBy: { _id: "owner-user" },
      },
    });
    expect(deployStore.live.has("deploy:owner-user:notes")).toBe(true);
  });

  it.each(["owner-user", "admin-user"])(
    "refuses %s a direct deploy of a Project with Test Cases",
    async (user) => {
      httpDoubles.testCases.countDocuments.mockResolvedValue(1);

      const response = await context.request
        .post("/api/projects/project-http/deploy")
        .set("user-token", userToken(user))
        .send({ prefix: user, ...FIRST });

      expect(response.status).toBe(400);
      expect(response.text).toBe(
        "This project has tests: save a draft and run them, then publish it"
      );
      expect(deployStore.stored.size).toBe(0);
      expect(deployStore.live.size).toBe(0);
    }
  );

  it("answers 409 when another Project's Deploy holds the address", async () => {
    seedVersion({
      prefix: "owner-user",
      slug: "notes",
      project: { _id: "project-2" },
    });

    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken())
      .send({ prefix: "owner-user", ...FIRST });

    expect(response.status).toBe(409);
    expect(response.text).toBe(
      "This Deploy address is used by another Project"
    );
    expect(deployStore.versionsAt("owner-user/notes")).toHaveLength(1);
    expect(deployStore.live.size).toBe(0);
  });

  it.each([
    { user: "owner-user", prefix: undefined, address: "notes" },
    { user: "member-user", prefix: undefined, address: "notes" },
    {
      user: "member-user",
      prefix: "member-user",
      address: "member-user/notes",
    },
    { user: "admin-user", prefix: "other-user", address: "other-user/notes" },
  ])(
    "lets $user deploy at prefix $prefix",
    async ({ user, prefix, address }) => {
      Object.assign(scenario.project, { team: { _id: "team-a" } });

      const response = await context.request
        .post("/api/projects/project-http/deploy")
        .set("user-token", userToken(user))
        .send({ prefix, ...FIRST });

      expect(response.status).toBe(204);
      expect(deployStore.versionsAt(address)).toHaveLength(1);
      expect(deployStore.live.size).toBe(1);
    }
  );

  it.each([
    { user: "owner-user", prefix: "other-user" },
    { user: "member-user", prefix: "owner-user" },
  ])(
    "refuses $user a new address under prefix $prefix",
    async ({ user, prefix }) => {
      Object.assign(scenario.project, { team: { _id: "team-a" } });

      const response = await context.request
        .post("/api/projects/project-http/deploy")
        .set("user-token", userToken(user))
        .send({ prefix, ...FIRST });

      expect(response.status).toBe(400);
      expect(response.text).toBe(
        `Only ${prefix} or an admin can deploy at ${prefix}/notes`
      );
      expect(deployStore.stored.size).toBe(0);
    }
  );

  it("lets a Team member redeploy the Project at an address under a teammate's prefix", async () => {
    Object.assign(scenario.project, { team: { _id: "team-a" } });
    seedVersion({
      prefix: "owner-user",
      slug: "notes",
      project: { _id: "project-http" },
    });

    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken("member-user"))
      .send({
        prefix: "owner-user",
        slug: "notes",
        whatIsChanged: "Second version of the API",
      });

    expect(response.status).toBe(204);
    expect(deployStore.versionsAt("owner-user/notes")).toHaveLength(2);
    expect(deployStore.currentAt("owner-user/notes")).toMatchObject({
      version: 2,
      whatIsChanged: "Second version of the API",
    });
  });

  it("refuses a Team member an address under a teammate's prefix that another Project holds", async () => {
    Object.assign(scenario.project, { team: { _id: "team-a" } });
    seedVersion({
      prefix: "owner-user",
      slug: "notes",
      project: { _id: "project-2" },
    });

    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken("member-user"))
      .send({ prefix: "owner-user", ...FIRST });

    expect(response.status).toBe(400);
    expect(deployStore.versionsAt("owner-user/notes")).toHaveLength(1);
  });

  it("answers 409 to an unprefixed Deploy at an address another Project holds", async () => {
    seedVersion({ slug: "notes", project: { _id: "project-2" } });

    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken("owner-user"))
      .send(FIRST);

    expect(response.status).toBe(409);
    expect(response.text).toBe(
      "This Deploy address is used by another Project"
    );
    expect(deployStore.versionsAt("notes")).toHaveLength(1);
    expect(deployStore.live.size).toBe(0);
  });
});

describe("What a Deploy changes", () => {
  it("keeps the trimmed text on both copies of the Deploy", async () => {
    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken())
      .send({
        prefix: "owner-user",
        slug: "notes",
        whatIsChanged: "  Summaries are shorter\n",
      });

    expect(response.status).toBe(204);
    expect(deployStore.currentAt("owner-user/notes")).toMatchObject({
      whatIsChanged: "Summaries are shorter",
    });
    expect(
      JSON.parse(deployStore.live.get("deploy:owner-user:notes"))
    ).toMatchObject({ whatIsChanged: "Summaries are shorter" });
  });

  it.each([
    { case: "missing", whatIsChanged: undefined },
    { case: "empty", whatIsChanged: "" },
    { case: "too short once trimmed", whatIsChanged: "  too short  " },
    { case: "too long", whatIsChanged: "x".repeat(1001) },
    { case: "9 characters, one of them an emoji", whatIsChanged: "Fix API 😀" },
    { case: "a number", whatIsChanged: 1234567890 },
    { case: "an object", whatIsChanged: {} },
  ])("refuses a Deploy whose text is $case", async ({ whatIsChanged }) => {
    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken())
      .send({ prefix: "owner-user", slug: "notes", whatIsChanged });

    expect(response.status).toBe(400);
    expect(deployStore.stored.size).toBe(0);
    expect(deployStore.live.size).toBe(0);
  });

  it("lists it with the Project's Deploys, and none for older ones", async () => {
    seedVersion(
      deployFixture({
        slug: "summarizer-v0",
        deployedAt: "2025-05-01T00:00:00.000Z",
      })
    );
    seedVersion(deployFixture({ whatIsChanged: "Summaries are shorter" }));

    const response = await context.request
      .get("/api/projects/project-http/deploys")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(
      response.body.map(({ slug, whatIsChanged }) => ({ slug, whatIsChanged }))
    ).toEqual([
      { slug: "summarizer", whatIsChanged: "Summaries are shorter" },
      { slug: "summarizer-v0", whatIsChanged: undefined },
    ]);
  });
});

describe("Launching a Deploy", () => {
  it("merges only the body's inputs and copies the Project's owner", async () => {
    deployStore.live.set(
      "deploy:owner-user:summarizer",
      JSON.stringify(deployFixture({ launchRequest: launchRequestFixture() }))
    );

    const response = await context.request
      .post("/api/owner-user/summarizer/launch")
      .set("user-token", userToken("other-user"))
      .send({
        inputs: { text: "from caller" },
        nodes: { echo_node: { inputs: { text: "ignored" } } },
        comment: "Nightly",
      });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      _id: "http-generated-id",
      url: expect.any(String),
    });
    expect(httpDoubles.launches.insertOne).toHaveBeenCalledOnce();
    expect(httpDoubles.launches.insertOne.mock.calls[0][0]).toMatchObject({
      launchedBy: { _id: "other-user" },
      project: { _id: "project-http", createdBy: { _id: "owner-user" } },
      launchRequest: {
        inputs: { enabled: false, count: 0, text: "from caller" },
        nodes: launchRequestFixture().nodes,
      },
      comment: "Nightly",
      calledVia: "api",
    });
  });

  it("answers 400 for inputs that aren't an object", async () => {
    deployStore.live.set(
      "deploy:owner-user:summarizer",
      JSON.stringify(deployFixture())
    );

    const response = await context.request
      .post("/api/owner-user/summarizer/launch")
      .set("user-token", userToken())
      .send({ inputs: "text" });

    expect(response.status).toBe(400);
    expect(httpDoubles.launches.insertOne).not.toHaveBeenCalled();
  });

  it("answers 404 for a missing Deploy", async () => {
    const response = await context.request
      .post("/api/owner-user/missing/launch")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
  });
});

describe("Reading a Deploy", () => {
  it("hides Secret Variables and the Project's owner", async () => {
    const environment = toInstance(
      { variables: { API_KEY: "secret", MODE: "fast" }, visible: ["MODE"] },
      Environment
    );
    encrypt(environment);
    deployStore.live.set(
      "deploy:owner-user:summarizer",
      JSON.stringify(deployFixture({ environment: toPlain(environment) }))
    );

    const response = await context.request
      .get("/api/owner-user/summarizer")
      .set("user-token", userToken("other-user"));

    expect(response.status).toBe(200);
    expect(response.body.environment.variables).toEqual({
      API_KEY: HIDDEN_STRING,
      MODE: "fast",
    });
    expect(response.body.project).toEqual({
      _id: "project-http",
      title: "Summarizer",
    });
  });
});
