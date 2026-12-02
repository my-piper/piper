import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import { hashOf } from "packages/api-tokens/tokens";
import { beforeEach, describe, expect, it } from "vitest";

const DAY = 24 * 60 * 60 * 1000;

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  context = await createHttpApp([
    () => import("api/me/api-tokens"),
    () => import("api/me/get-me"),
  ]);
});

function inDays(days: number) {
  return new Date(HTTP_TEST_TIME.getTime() + days * DAY).toISOString();
}

function create(body: object, user = "owner-user") {
  return context.request
    .post("/api/me/api-tokens")
    .set("user-token", userToken(user))
    .send(body);
}

describe("API token routes", () => {
  it.each([
    { route: "GET", send: () => context.request.get("/api/me/api-tokens") },
    {
      route: "POST",
      send: () =>
        context.request
          .post("/api/me/api-tokens")
          .send({ name: "CI", expiresAt: null }),
    },
    {
      route: "DELETE",
      send: () => context.request.delete("/api/me/api-tokens/token-1"),
    },
  ])("refuse anonymous $route", async ({ send }) => {
    const response = await send();

    expect(response.status).toBe(401);
    expect(httpDoubles.apiTokens.insertOne).not.toHaveBeenCalled();
    expect(httpDoubles.apiTokens.deleteOne).not.toHaveBeenCalled();
  });
});

describe("API token management with an API token", () => {
  it.each([
    { route: "GET", send: () => context.request.get("/api/me/api-tokens") },
    {
      route: "POST",
      send: () =>
        context.request
          .post("/api/me/api-tokens")
          .send({ name: "minted", expiresAt: null }),
    },
    {
      route: "DELETE",
      send: () => context.request.delete("/api/me/api-tokens/token-b"),
    },
  ])(
    "refuses $route so a leaked token can't outlive its revocation",
    async ({ send }) => {
      const token = scenario.issueApiToken("owner-user", { _id: "token-a" });
      scenario.issueApiToken("owner-user", { _id: "token-b" });

      const response = await send().set("api-token", token);

      expect(response.status).toBe(400);
      expect(response.text).toBe(
        "API tokens can't manage API tokens; sign in instead"
      );
      expect(httpDoubles.apiTokens.insertOne).not.toHaveBeenCalled();
      expect(scenario.apiTokens.has("token-b")).toBe(true);
    }
  );

  it("refuses an API token sent next to a user token", async () => {
    const token = scenario.issueApiToken();

    const response = await create({ name: "minted", expiresAt: null }).set(
      "api-token",
      token
    );

    expect(response.status).toBe(400);
    expect(httpDoubles.apiTokens.insertOne).not.toHaveBeenCalled();
  });
});

describe("API token creation", () => {
  it("returns the token once and stores only its hash", async () => {
    const response = await create({ name: "  CI  ", expiresAt: inDays(30) });

    const { token, ...record } = response.body;
    const stored = scenario.apiTokens.get("http-generated-id");
    expect(response.status).toBe(200);
    expect(token).toMatch(/^pip_http-generated-id_[A-Za-z0-9_-]{43}$/);
    expect(record).toEqual({
      _id: "http-generated-id",
      name: "CI",
      hint: "pip_http-generated-id_",
      createdAt: HTTP_TEST_TIME.toISOString(),
      expiresAt: inDays(30),
    });
    expect(stored).toEqual({
      _id: "http-generated-id",
      user: "owner-user",
      name: "CI",
      hash: hashOf(token),
      createdAt: HTTP_TEST_TIME,
      expiresAt: new Date(inDays(30)),
    });
  });

  it("issues a token that authenticates as its creator", async () => {
    const created = await create({ name: "CI", expiresAt: null });

    const response = await context.request
      .get("/api/me")
      .set("api-token", created.body.token);

    expect(created.body.expiresAt).toBeNull();
    expect(response.status).toBe(200);
    expect(response.body._id).toBe("owner-user");
  });

  it.each([
    { kind: "no name", body: { expiresAt: null } },
    { kind: "a blank name", body: { name: "   ", expiresAt: null } },
    { kind: "a long name", body: { name: "x".repeat(65), expiresAt: null } },
    { kind: "no expiry", body: { name: "CI" } },
    { kind: "a past expiry", body: { name: "CI", expiresAt: inDays(-1) } },
    {
      kind: "an expiry over a year",
      body: { name: "CI", expiresAt: inDays(367) },
    },
    { kind: "a malformed expiry", body: { name: "CI", expiresAt: "soon" } },
  ])("refuses $kind", async ({ body }) => {
    const response = await create(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.apiTokens.insertOne).not.toHaveBeenCalled();
  });

  it("refuses a 21st active token", async () => {
    for (let i = 0; i < 20; i++) scenario.issueApiToken("owner-user");
    scenario.issueApiToken("owner-user", { expiresAt: new Date(0) });

    const response = await create({ name: "CI", expiresAt: null });

    expect(response.status).toBe(400);
    expect(response.text).toBe(
      "You can have at most 20 API tokens; revoke one first"
    );
    expect(httpDoubles.apiTokens.insertOne).not.toHaveBeenCalled();
  });

  it("leaves the user's earlier tokens working", async () => {
    const earlier = scenario.issueApiToken("owner-user", { _id: "earlier" });

    await create({ name: "later", expiresAt: null });
    const response = await context.request
      .get("/api/me")
      .set("api-token", earlier);

    expect(response.status).toBe(200);
    expect(scenario.apiTokens.size).toBe(2);
  });
});

describe("API token listing", () => {
  it("lists the caller's active tokens without secrets, newest first", async () => {
    scenario.issueApiToken("owner-user", {
      _id: "old",
      createdAt: new Date(HTTP_TEST_TIME.getTime() - DAY),
      lastUsedAt: HTTP_TEST_TIME,
    });
    scenario.issueApiToken("owner-user", { _id: "new" });
    scenario.issueApiToken("owner-user", {
      _id: "expired",
      expiresAt: new Date(0),
    });
    scenario.issueApiToken("other-user", { _id: "foreign" });

    const response = await context.request
      .get("/api/me/api-tokens")
      .set("user-token", userToken());

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      {
        _id: "new",
        name: "Test token",
        hint: "pip_new_",
        createdAt: HTTP_TEST_TIME.toISOString(),
        expiresAt: null,
      },
      {
        _id: "old",
        name: "Test token",
        hint: "pip_old_",
        createdAt: new Date(HTTP_TEST_TIME.getTime() - DAY).toISOString(),
        expiresAt: null,
        lastUsedAt: HTTP_TEST_TIME.toISOString(),
      },
    ]);
  });
});

describe("API token revocation", () => {
  it("stops the token from working", async () => {
    const token = scenario.issueApiToken("owner-user", { _id: "token-a" });

    const revoked = await context.request
      .delete("/api/me/api-tokens/token-a")
      .set("user-token", userToken());
    const response = await context.request
      .get("/api/me")
      .set("api-token", token);

    expect(revoked.status).toBe(204);
    expect(response.status).toBe(401);
    expect(response.text).toBe("Wrong API token");
  });

  it("leaves the user's other tokens working", async () => {
    scenario.issueApiToken("owner-user", { _id: "token-a" });
    const other = scenario.issueApiToken("owner-user", { _id: "token-b" });

    await context.request
      .delete("/api/me/api-tokens/token-a")
      .set("user-token", userToken());
    const response = await context.request
      .get("/api/me")
      .set("api-token", other);

    expect(response.status).toBe(200);
  });

  it("answers 404 for another user's token and keeps it", async () => {
    scenario.issueApiToken("other-user", { _id: "token-a" });

    const response = await context.request
      .delete("/api/me/api-tokens/token-a")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
    expect(scenario.apiTokens.has("token-a")).toBe(true);
  });
});
