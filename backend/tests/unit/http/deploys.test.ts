import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { userToken } from "../../fixtures/http";
import { launchRequestFixture, pipelineFixture } from "../../fixtures/pipeline";
import { HIDDEN_STRING } from "consts/core";
import { toInstance, toPlain } from "utils/transform";
import { Environment } from "models/environment";
import { encrypt } from "packages/environment/crypt-environment";
import { MongoServerError } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;
let redisResponses: Map<string, string>;

beforeEach(async () => {
  ({ redisResponses } = httpScenario());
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
    _id: "owner-user_summarizer",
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
    httpDoubles.deploysCursor.toArray.mockResolvedValue([
      deployFixture(),
      deployFixture({
        slug: "no_outputs",
        pipeline: { ...pipelineFixture(), outputs: {} },
      }),
      deployFixture({
        slug: "unfed_outputs",
        pipeline: {
          ...pipelineFixture(),
          outputs: { unused: { type: "string" } },
        },
      }),
    ]);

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
    expect(httpDoubles.deploys.find).toHaveBeenCalledWith(
      { prefix: { $in: ["owner-user"] } },
      expect.anything()
    );
    expect(httpDoubles.deploysCursor.sort).toHaveBeenCalledWith({
      deployedAt: -1,
    });
  });

  it.each([
    { user: "owner-user", prefixes: ["owner-user"] },
    { user: "admin-user", prefixes: ["admin-user", null] },
  ])("lists $prefixes for $user", async ({ user, prefixes }) => {
    const response = await context.request
      .get("/api/me/deploys")
      .set("user-token", userToken(user));

    expect(response.status).toBe(200);
    expect(httpDoubles.deploys.find).toHaveBeenCalledWith(
      { prefix: { $in: prefixes } },
      expect.anything()
    );
  });

  it("rejects an anonymous request", async () => {
    const response = await context.request.get("/api/me/deploys");

    expect(response.status).toBe(401);
  });
});

describe("Sockets of a Deploy", () => {
  it("returns the pipeline inputs and outputs as Node inputs and outputs", async () => {
    redisResponses.set(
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
    redisResponses.set(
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

describe("Deploying a Project", () => {
  it("writes the Deploy stored at exactly its prefix and slug", async () => {
    httpDoubles.deploys.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken())
      .send({
        prefix: "owner-user",
        slug: "notes",
        whatIsChanged: "First version of the API",
      });

    expect(response.status).toBe(204);
    expect(httpDoubles.deploys.updateOne).toHaveBeenCalledExactlyOnceWith(
      {
        _id: "owner-user_notes",
        prefix: "owner-user",
        slug: "notes",
        "project._id": "project-http",
      },
      {
        $set: expect.objectContaining({
          project: {
            _id: "project-http",
            title: expect.any(String),
            createdBy: { _id: "owner-user" },
          },
        }),
        // a deploy drops the optional fields it lacks: an earlier scope or
        // a published Draft's attribution (#751)
        $unset: { scope: "", draftedBy: "", draftedAt: "" },
      },
      { upsert: true }
    );
    expect(httpDoubles.redis.set).toHaveBeenCalledWith(
      "deploy:owner-user:notes",
      expect.any(String)
    );
  });

  it("answers 409 when another Deploy has the joined ID", async () => {
    // the unprefixed Deploy "owner-user_notes" is stored under that `_id`
    httpDoubles.deploys.updateOne.mockRejectedValue(
      new MongoServerError({
        message: "E11000 duplicate key error",
        code: 11000,
        keyPattern: { _id: 1 },
      })
    );

    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken())
      .send({
        prefix: "owner-user",
        slug: "notes",
        whatIsChanged: "First version of the API",
      });

    expect(response.status).toBe(409);
    expect(response.text).toBe("This Deploy address is taken");
    expect(httpDoubles.redis.set).not.toHaveBeenCalled();
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it("answers 409 when another Project's Deploy holds the address", async () => {
    httpDoubles.deploys.updateOne.mockRejectedValue(
      new MongoServerError({
        message: "E11000 duplicate key error",
        code: 11000,
        keyPattern: { _id: 1 },
      })
    );
    httpDoubles.deploys.findOne.mockResolvedValue({ _id: "owner-user_notes" });

    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken())
      .send({
        prefix: "owner-user",
        slug: "notes",
        whatIsChanged: "First version of the API",
      });

    expect(response.status).toBe(409);
    expect(response.text).toBe(
      "This Deploy address is used by another Project"
    );
    expect(httpDoubles.redis.set).not.toHaveBeenCalled();
    expect(httpDoubles.projects.updateOne).not.toHaveBeenCalled();
  });

  it.each([
    { user: "owner-user", prefix: "other-user" },
    { user: "owner-user", prefix: undefined },
  ])(
    "refuses $user a Deploy under prefix $prefix",
    async ({ user, prefix }) => {
      const response = await context.request
        .post("/api/projects/project-http/deploy")
        .set("user-token", userToken(user))
        .send({
          prefix,
          slug: "notes",
          whatIsChanged: "First version of the API",
        });

      expect(response.status).toBe(400);
      expect(httpDoubles.deploys.updateOne).not.toHaveBeenCalled();
    }
  );
});

describe("What a Deploy changes", () => {
  it("keeps the trimmed text on both copies of the Deploy", async () => {
    httpDoubles.deploys.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken())
      .send({
        prefix: "owner-user",
        slug: "notes",
        whatIsChanged: "  Summaries are shorter\n",
      });

    expect(response.status).toBe(204);
    expect(httpDoubles.deploys.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $set: expect.objectContaining({
          whatIsChanged: "Summaries are shorter",
        }),
      }),
      { upsert: true }
    );
    const [, live] = httpDoubles.redis.set.mock.calls.find(
      ([key]) => key === "deploy:owner-user:notes"
    );
    expect(JSON.parse(live as string)).toMatchObject({
      whatIsChanged: "Summaries are shorter",
    });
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
    expect(httpDoubles.deploys.updateOne).not.toHaveBeenCalled();
    expect(httpDoubles.redis.set).not.toHaveBeenCalled();
  });

  it("lists it with the Project's Deploys, and none for older ones", async () => {
    httpDoubles.deploysCursor.toArray.mockResolvedValue([
      deployFixture({ whatIsChanged: "Summaries are shorter" }),
      deployFixture({ slug: "summarizer-v0" }),
    ]);

    const response = await context.request
      .get("/api/projects/project-http/deploys")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(httpDoubles.deploys.find).toHaveBeenCalledWith(
      { "project._id": "project-http" },
      { projection: expect.objectContaining({ whatIsChanged: 1 }) }
    );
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
    redisResponses.set(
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
    redisResponses.set(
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
    redisResponses.set(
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
