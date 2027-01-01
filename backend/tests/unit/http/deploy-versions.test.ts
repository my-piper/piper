import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { deployStore, seedVersion } from "../../helpers/deploy-store";
import {
  HTTP_TEST_TIME,
  httpUserFixture,
  userToken,
} from "../../fixtures/http";
import { pipelineFixture } from "../../fixtures/pipeline";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Deploy versions (ADR 0023): owner-user owns the project, shared with
// "team-a" whose other member is member-user; admin-user is in no Team and
// other-user has no access.
const LOCK = {
  createdBy: { _id: "admin-user" },
  createdAt: new Date("2025-02-01T00:00:00.000Z"),
};
const LOCKED_MESSAGE =
  "This project is locked: only an admin can deploy it, delete its live deploys or delete the project";
const BASE = "/api/projects/project-http/deploys";
const ADDRESS = "owner-user/summarizer";
const LATER = new Date("2026-03-01T00:00:00.000Z");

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
  httpDoubles.usersCursor.toArray.mockResolvedValue([
    { _id: "member-user", name: "Mia Member" },
  ]);
  context = await createHttpApp([
    () => import("api/projects/deploys"),
    () => import("api/projects/deploy-project"),
    () => import("api/deploys/remove-deploy"),
    () => import("api/me/list-deploys"),
  ]);
});

function locked() {
  Object.assign(scenario.project, { lock: structuredClone(LOCK) });
}

function deploy(user: string, slug = "summarizer", prefix = "owner-user") {
  return context.request
    .post("/api/projects/project-http/deploy")
    .set("user-token", userToken(user))
    .send({ prefix, slug, whatIsChanged: `Change by ${user}` });
}

function list(query: object = {}, user = "owner-user") {
  return context.request
    .get(BASE)
    .query(query)
    .set("user-token", userToken(user));
}

function makeCurrent(version: string, user = "owner-user") {
  return context.request
    .post(`${BASE}/${version}/current`)
    .set("user-token", userToken(user));
}

function removeAddress(user: string) {
  return context.request
    .delete(`/api/deploys/${ADDRESS}`)
    .set("user-token", userToken(user));
}

function deleteVersion(version: string, user = "owner-user") {
  return context.request
    .delete(`${BASE}/${version}`)
    .set("user-token", userToken(user));
}

// the `_id` of the stored version of the address
function idOf(version: number, address = ADDRESS) {
  return deployStore.versionsAt(address)[version - 1]._id as string;
}

function liveVersion(address = "owner-user:summarizer") {
  return JSON.parse(deployStore.live.get(`deploy:${address}`) ?? "null");
}

describe("listing the versions of a Project's Deploys", () => {
  it("lists the newest first with their number, current mark and who made one current", async () => {
    await deploy("owner-user");
    vi.setSystemTime(LATER);
    await deploy("member-user");

    const response = await list();

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      expect.objectContaining({
        _id: idOf(2),
        version: 2,
        slug: "summarizer",
        prefix: "owner-user",
        whatIsChanged: "Change by member-user",
        deployedBy: { _id: "member-user", name: "Mia Member" },
        current: true,
        currentSince: LATER.toISOString(),
        currentBy: { _id: "member-user", name: "Mia Member" },
      }),
      expect.objectContaining({
        _id: idOf(1),
        version: 1,
        whatIsChanged: "Change by owner-user",
        current: false,
      }),
    ]);
    expect(response.body[1]).not.toHaveProperty("currentSince");
    expect(response.body[1]).not.toHaveProperty("currentBy");
    expect(response.body[0]).not.toHaveProperty("pipeline");
  });

  it("lists nothing of another Project's Deploys", async () => {
    await deploy("owner-user");
    seedVersion({
      prefix: "owner-user",
      slug: "other",
      project: { _id: "project-2", title: "Other" },
    });

    const response = await list();

    expect(response.status).toBe(200);
    expect(response.body.map(({ slug }) => slug)).toEqual(["summarizer"]);
  });

  it.each([
    { filter: "owner-user/summarizer", slugs: ["summarizer", "summarizer"] },
    { filter: "notes", slugs: ["notes"] },
    { filter: "owner-user/missing", slugs: [] },
  ])("lists only the versions at deploy=$filter", async ({ filter, slugs }) => {
    await deploy("owner-user");
    await deploy("owner-user");
    await context.request
      .post("/api/projects/project-http/deploy")
      .set("user-token", userToken("owner-user"))
      .send({ slug: "notes", whatIsChanged: "Unprefixed Deploy" });

    const response = await list({ deploy: filter });

    expect(response.status).toBe(200);
    expect(response.body.map(({ slug }) => slug)).toEqual(slugs);
  });

  it("pages by the last version of the page before", async () => {
    for (let day = 1; day <= 21; day += 1) {
      seedVersion(
        {
          prefix: "owner-user",
          slug: "summarizer",
          project: { _id: "project-http" },
          deployedAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
        },
        { current: day === 21 }
      );
    }

    const first = await list();
    const second = await list({ cursor: first.body[19]._id });

    expect(first.body).toHaveLength(20);
    expect(first.body.map(({ version }) => version)).toEqual(
      Array.from({ length: 20 }, (_, index) => 21 - index)
    );
    expect(second.status).toBe(200);
    expect(second.body.map(({ version }) => version)).toEqual([1]);
  });

  it("answers a page of the size asked for", async () => {
    for (let day = 1; day <= 3; day += 1) {
      seedVersion({
        prefix: "owner-user",
        slug: "summarizer",
        project: { _id: "project-http" },
        deployedAt: new Date(Date.UTC(2026, 0, day)).toISOString(),
      });
    }

    const response = await list({ limit: "2" });

    expect(response.status).toBe(200);
    expect(response.body.map(({ version }) => version)).toEqual([3, 2]);
  });

  it.each([
    { name: "no version", cursor: "0123456789abcdef01234567" },
    { name: "another Project's version", cursor: "foreign" },
  ])("lists nothing after a cursor that names $name", async ({ cursor }) => {
    seedVersion({
      prefix: "owner-user",
      slug: "summarizer",
      project: { _id: "project-http" },
    });
    const foreign = seedVersion({
      prefix: "other-user",
      slug: "summarizer",
      project: { _id: "project-2" },
    });

    const response = await list({
      cursor: cursor === "foreign" ? foreign : cursor,
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  it.each([
    { name: "a deploy path with two slashes", query: { deploy: "a/b/c" } },
    { name: "a deploy with a space", query: { deploy: "a b" } },
    { name: "an empty slug", query: { deploy: "owner-user/" } },
    { name: "a cursor that isn't an id", query: { cursor: "not-an-id" } },
    { name: "a cursor of the wrong length", query: { cursor: "abc123" } },
    { name: "an empty page", query: { limit: "0" } },
    { name: "a page over 100", query: { limit: "101" } },
  ])("answers 400 to $name", async ({ query }) => {
    const response = await list(query);

    expect(response.status).toBe(400);
  });

  it("hides the versions from a user without access", async () => {
    await deploy("owner-user");

    const response = await list({}, "other-user");

    expect(response.status).toBe(404);
  });

  it("rejects an anonymous request", async () => {
    const response = await context.request.get(BASE);

    expect(response.status).toBe(401);
  });
});

describe("making a version current", () => {
  it("rewrites the live copy to the version and records who and when", async () => {
    await deploy("owner-user");
    await deploy("owner-user");
    const first = idOf(1);
    vi.setSystemTime(LATER);

    const response = await makeCurrent(first, "member-user");

    expect(response.status).toBe(204);
    expect(liveVersion()).toMatchObject({ _id: first, version: 1 });
    expect(deployStore.addresses.get(ADDRESS)).toMatchObject({
      current: first,
      currentSince: LATER,
      currentBy: { _id: "member-user" },
      lastVersion: 2,
    });
    expect(deployStore.versionsAt(ADDRESS)).toHaveLength(2);
  });

  it("only rewrites the live copy of the version that is current", async () => {
    await deploy("owner-user");
    const current = idOf(1);
    deployStore.live.delete("deploy:owner-user:summarizer");
    vi.setSystemTime(LATER);

    const response = await makeCurrent(current, "member-user");

    expect(response.status).toBe(204);
    expect(liveVersion()).toMatchObject({ _id: current });
    expect(deployStore.addresses.get(ADDRESS)).toMatchObject({
      currentSince: HTTP_TEST_TIME,
      currentBy: { _id: "owner-user" },
    });
  });

  it.each(["owner-user", "member-user"])(
    "refuses %s on a locked Project",
    async (user) => {
      await deploy("owner-user");
      await deploy("owner-user");
      const first = idOf(1);
      locked();

      const response = await makeCurrent(first, user);

      expect(response.status).toBe(403);
      expect(response.text).toBe(LOCKED_MESSAGE);
      expect(liveVersion()).toMatchObject({ version: 2 });
      expect(deployStore.currentAt(ADDRESS)).toMatchObject({ version: 2 });
    }
  );

  it("lets an admin on a locked Project", async () => {
    await deploy("owner-user");
    await deploy("owner-user");
    const first = idOf(1);
    locked();

    const response = await makeCurrent(first, "admin-user");

    expect(response.status).toBe(204);
    expect(liveVersion()).toMatchObject({ _id: first });
    expect(deployStore.addresses.get(ADDRESS)).toMatchObject({
      currentBy: { _id: "admin-user" },
    });
  });

  it("answers 404 to a version of another Project", async () => {
    await deploy("owner-user");
    const foreign = seedVersion({
      prefix: "other-user",
      slug: "summarizer",
      project: { _id: "project-2" },
    });

    const response = await makeCurrent(foreign);

    expect(response.status).toBe(404);
    expect(deployStore.live.size).toBe(1);
    expect(deployStore.addresses.get("other-user/summarizer")).toMatchObject({
      current: foreign,
    });
  });

  it("answers 404 to a version that doesn't exist", async () => {
    const response = await makeCurrent("f".repeat(24));

    expect(response.status).toBe(404);
  });

  it("hides it from a user without access", async () => {
    await deploy("owner-user");
    await deploy("owner-user");
    const first = idOf(1);

    const response = await makeCurrent(first, "other-user");

    expect(response.status).toBe(404);
    expect(liveVersion()).toMatchObject({ version: 2 });
  });
});

describe("reading the sockets of a version", () => {
  function sockets(version: string, user = "owner-user") {
    return context.request
      .get(`${BASE}/${version}/sockets`)
      .set("user-token", userToken(user));
  }

  it("answers the inputs and outputs the version was deployed with", async () => {
    await deploy("owner-user");
    const first = idOf(1);
    delete (scenario.project.pipeline as { inputs?: object }).inputs;
    await deploy("owner-user");

    const response = await sockets(first, "member-user");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      prefix: "owner-user",
      slug: "summarizer",
      inputs: {
        enabled: { type: "boolean", title: "enabled" },
        count: { type: "integer", default: 5 },
        text: { type: "string" },
      },
      outputs: { result: { type: "json", title: "result" } },
    });
    expect(response.body.inputs.enabled).not.toHaveProperty("flows");
  });

  it("hides it from a user without access", async () => {
    await deploy("owner-user");

    const response = await sockets(idOf(1), "other-user");

    expect(response.status).toBe(404);
  });

  it("answers 404 to a version of another Project", async () => {
    const foreign = seedVersion({
      prefix: "other-user",
      slug: "summarizer",
      project: { _id: "project-2" },
    });

    const response = await sockets(foreign);

    expect(response.status).toBe(404);
  });
});

describe("deleting a version", () => {
  it("deletes a version that isn't current and keeps the others", async () => {
    await deploy("owner-user");
    await deploy("owner-user");
    const first = idOf(1);
    const second = idOf(2);

    const response = await deleteVersion(first);

    expect(response.status).toBe(204);
    expect(deployStore.versionsAt(ADDRESS).map(({ _id }) => _id)).toEqual([
      second,
    ]);
    expect(deployStore.addresses.get(ADDRESS)).toMatchObject({
      current: second,
    });
    expect(liveVersion()).toMatchObject({ _id: second });
  });

  it("answers 409 to the current version", async () => {
    await deploy("owner-user");
    const current = idOf(1);

    const response = await deleteVersion(current);

    expect(response.status).toBe(409);
    expect(response.text).toBe(
      "This is the current version of its Deploy: make another one current first"
    );
    expect(deployStore.versionsAt(ADDRESS)).toHaveLength(1);
    expect(liveVersion()).toMatchObject({ _id: current });
  });

  it.each(["owner-user", "member-user"])(
    "lets %s delete a version on a locked Project",
    async (user) => {
      await deploy("owner-user");
      await deploy("owner-user");
      const first = idOf(1);
      locked();

      const response = await deleteVersion(first, user);

      expect(response.status).toBe(204);
      expect(deployStore.versionsAt(ADDRESS)).toHaveLength(1);
    }
  );

  it("hides it from a user without access", async () => {
    await deploy("owner-user");
    await deploy("owner-user");
    const first = idOf(1);

    const response = await deleteVersion(first, "other-user");

    expect(response.status).toBe(404);
    expect(deployStore.versionsAt(ADDRESS)).toHaveLength(2);
  });

  it("answers 404 to a version of another Project", async () => {
    const foreign = seedVersion(
      {
        prefix: "other-user",
        slug: "summarizer",
        project: { _id: "project-2" },
      },
      { current: false }
    );

    const response = await deleteVersion(foreign);

    expect(response.status).toBe(404);
    expect(deployStore.stored.has(foreign)).toBe(true);
  });
});

describe("removing a Deploy address", () => {
  it("removes every version, the address and the live copy", async () => {
    await deploy("owner-user");
    await deploy("owner-user");
    await deploy("owner-user", "notes");

    const response = await removeAddress("owner-user");

    expect(response.status).toBe(204);
    expect(deployStore.versionsAt(ADDRESS)).toEqual([]);
    expect([...deployStore.addresses.keys()]).toEqual(["owner-user/notes"]);
    expect([...deployStore.live.keys()]).toEqual(["deploy:owner-user:notes"]);
  });

  it.each(["owner-user", "member-user"])(
    "refuses %s on a locked Project and keeps the Deploy",
    async (user) => {
      await deploy("owner-user");
      await deploy("owner-user");
      locked();

      const response = await removeAddress(user);

      expect(response.status).toBe(403);
      expect(response.text).toBe(LOCKED_MESSAGE);
      expect(deployStore.versionsAt(ADDRESS)).toHaveLength(2);
      expect(liveVersion()).toMatchObject({ version: 2 });
    }
  );

  it("hides a locked Project's Deploy from a user without access", async () => {
    await deploy("owner-user");
    locked();

    const response = await removeAddress("other-user");

    expect(response.status).toBe(404);
    expect(deployStore.versionsAt(ADDRESS)).toHaveLength(1);
  });

  it("lets an admin on a locked Project", async () => {
    await deploy("owner-user");
    locked();

    const response = await removeAddress("admin-user");

    expect(response.status).toBe(204);
    expect(deployStore.versionsAt(ADDRESS)).toEqual([]);
    expect(deployStore.live.size).toBe(0);
  });
});

describe("picking a Deploy", () => {
  it("lists only the current version of each address", async () => {
    httpDoubles.projectsCursor.toArray.mockResolvedValue([
      { _id: "project-http" },
    ]);
    const deployed = {
      prefix: "owner-user",
      slug: "summarizer",
      project: { _id: "project-http", title: "Summarizer" },
      pipeline: pipelineFixture(),
    };
    seedVersion(
      { ...deployed, deployedAt: "2025-05-01T00:00:00.000Z" },
      { current: false }
    );
    seedVersion({ ...deployed, deployedAt: "2025-06-01T00:00:00.000Z" });
    seedVersion(
      { ...deployed, deployedAt: "2025-07-01T00:00:00.000Z" },
      { current: false }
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
});
