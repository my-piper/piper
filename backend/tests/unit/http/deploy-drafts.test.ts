import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore } from "../../helpers/deploy-store";
import { httpUserFixture, userToken } from "../../fixtures/http";
import { HIDDEN_STRING } from "consts/core";
import { toInstance, toPlain } from "utils/transform";
import { Environment } from "models/environment";
import { encrypt } from "packages/environment/crypt-environment";
import { beforeEach, describe, expect, it } from "vitest";

// Deploy Drafts (ADR 0021): owner-user owns the project, shared with "team-a"
// whose other member is member-user; admin-user is in no Team.
const LOCK = {
  createdBy: { _id: "admin-user" },
  createdAt: new Date("2025-02-01T00:00:00.000Z"),
};
const LOCKED_MESSAGE =
  "This project is locked: only an admin can deploy or delete it";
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
  context = await createHttpApp([() => import("api/projects/drafts")]);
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
function publish(user: string, prefix = "owner-user") {
  const draft = deployStore.drafts.get(`${prefix}_summarizer`);
  return context.request
    .post(`${BASE}/${prefix}/summarizer/publish`)
    .set("user-token", userToken(user))
    .send({
      draftedAt: draft && new Date(draft.draftedAt as string).toISOString(),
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
    expect(deployStore.stored.get("owner-user_summarizer")).toMatchObject({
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
    expect(deployStore.stored.get("owner-user_summarizer")).toMatchObject({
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
    expect(deployStore.stored.get("owner-user_summarizer")).toMatchObject({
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
    expect(deployStore.drafts.get("owner-user_summarizer")).toMatchObject({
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
    expect(deployStore.drafts.has("someone-else_summarizer")).toBe(true);
  });
});

describe("Drafts of a Project without access", () => {
  it.each([
    { method: "post", path: BASE },
    { method: "get", path: BASE },
    { method: "get", path: `${BASE}/owner-user/summarizer` },
    { method: "post", path: `${BASE}/owner-user/summarizer/publish` },
    { method: "post", path: `${BASE}/owner-user/summarizer/launch` },
    { method: "delete", path: `${BASE}/owner-user/summarizer` },
  ] as const)("answers 404 to $method $path", async ({ method, path }) => {
    deployStore.drafts.set("owner-user_summarizer", {
      _id: "owner-user_summarizer",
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

describe("Listing Drafts", () => {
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

describe("Testing a Draft", () => {
  it("refuses an API Token", async () => {
    await prepare("owner-user");
    const token = scenario.issueApiToken("owner-user");

    const response = await context.request
      .post(`${BASE}/owner-user/summarizer/launch`)
      .set("api-token", token)
      .send({});

    expect(response.status).toBe(400);
    expect(httpDoubles.launches.insertOne).not.toHaveBeenCalled();
  });

  it("launches the Draft from the web app without naming a Deploy", async () => {
    await prepare("owner-user");

    const response = await context.request
      .post(`${BASE}/owner-user/summarizer/launch`)
      .set("user-token", userToken("owner-user"))
      .send({ inputs: { text: "from tester" } });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      _id: "http-generated-id",
      url: expect.any(String),
    });
    const [launch] = httpDoubles.launches.insertOne.mock.calls[0];
    expect(launch).toMatchObject({
      calledVia: "draft",
      launchedBy: { _id: "owner-user" },
      comment: "Draft test of owner-user/summarizer",
      launchRequest: { inputs: { text: "from tester" } },
    });
    expect(launch).not.toHaveProperty("deploy");
  });
});
