import { httpDoubles } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import {
  HTTP_TEST_SECRET,
  httpUserFixture,
  userToken,
} from "../../fixtures/http";
import jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it } from "vitest";

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  scenario = httpScenario();
  context = await createHttpApp();
  const { handle, checkLogged } = await import("utils/http");
  const { toPlain } = await import("utils/transform");
  context.app.get(
    "/identity",
    handle(({ currentUser }) => async () => {
      checkLogged(currentUser);
      return toPlain(currentUser);
    })
  );
});

describe("user-token authentication", () => {
  it("authenticates a signed token and loads current roles from storage", async () => {
    const token = userToken("owner-user");

    const response = await context.request
      .get("/identity")
      .set("user-token", token);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      _id: "owner-user",
      email: "owner-user@example.com",
      roles: [],
    });
    expect(response.body.createdAt).toBe("2025-01-01T00:00:00.000Z");
    expect(httpDoubles.users.findOne).toHaveBeenCalledWith(
      { _id: "owner-user" },
      {
        projection: {
          _id: 1,
          name: 1,
          prefix: 1,
          email: 1,
          roles: 1,
          createdAt: 1,
        },
      }
    );
  });

  it.each(["malformed", "wrong signature", "expired", "unknown user"])(
    "rejects a %s token",
    async (kind) => {
      const token =
        kind === "malformed"
          ? "not-a-token"
          : kind === "wrong signature"
            ? jwt.sign({ _id: "owner-user" }, "wrong-secret", {
                expiresIn: "1h",
              })
            : kind === "expired"
              ? userToken("owner-user", { expiresIn: -1 })
              : userToken("missing-user");

      const response = await context.request
        .get("/identity")
        .set("user-token", token);

      expect(response.status).toBe(401);
      expect(response.text).toBe("Wrong user token");
      expect(response.type).toBe("text/plain");
      expect(httpDoubles.captureException).not.toHaveBeenCalled();
    }
  );

  it("rejects a signed token without an expiry", async () => {
    const token = jwt.sign({ _id: "owner-user" }, HTTP_TEST_SECRET);

    const response = await context.request
      .get("/identity")
      .set("user-token", token);

    expect(response.status).toBe(401);
    expect(response.text).toBe("Wrong user token");
    expect(httpDoubles.users.findOne).not.toHaveBeenCalled();
  });

  it("rejects a deleted user's otherwise valid token", async () => {
    const token = userToken();
    scenario.users.delete("owner-user");

    const response = await context.request
      .get("/identity")
      .set("user-token", token);

    expect(response.status).toBe(401);
  });

  it("rejects a token issued before the migration, which names the old login", async () => {
    scenario.users.set(
      "a1b2c3d4e5",
      httpUserFixture("a1b2c3d4e5", [], { prefix: "jane" })
    );

    const response = await context.request
      .get("/identity")
      .set("user-token", userToken("jane"));

    expect(response.status).toBe(401);
    expect(response.text).toBe("Wrong user token");
  });

  it("does not trust roles supplied in token claims", async () => {
    const token = jwt.sign(
      { _id: "owner-user", roles: ["admin"] },
      HTTP_TEST_SECRET,
      { expiresIn: "1h" }
    );

    const response = await context.request
      .get("/identity")
      .set("user-token", token);

    expect(response.status).toBe(200);
    expect(response.body.roles).toEqual([]);
  });

  it("answers 401 when no login is supplied", async () => {
    const response = await context.request.get("/identity");

    expect(response.status).toBe(401);
    expect(response.text).toBe("You aren't logged");
    expect(httpDoubles.users.findOne).not.toHaveBeenCalled();
  });
});

describe("api-token authentication", () => {
  it("finds the token by its ID and checks its hash", async () => {
    const token = scenario.issueApiToken("owner-user", { _id: "token-a" });

    const response = await context.request
      .get("/identity")
      .set("api-token", token);

    expect(response.status).toBe(200);
    expect(response.body._id).toBe("owner-user");
    expect(httpDoubles.apiTokens.findOne).toHaveBeenCalledExactlyOnceWith({
      _id: "token-a",
    });
  });

  it.each([
    { kind: "malformed", token: () => "not-a-token" },
    { kind: "a user token", token: () => userToken() },
    { kind: "unknown", token: () => "pip_missing_c2VjcmV0" },
    {
      kind: "a wrong secret",
      token: () =>
        scenario.issueApiToken("owner-user", { _id: "token-a" }) + "x",
    },
    {
      kind: "revoked",
      token: () => {
        const token = scenario.issueApiToken("owner-user", { _id: "token-a" });
        scenario.apiTokens.delete("token-a");
        return token;
      },
    },
    {
      kind: "expired",
      token: () =>
        scenario.issueApiToken("owner-user", {
          expiresAt: new Date(Date.now() - 1000),
        }),
    },
  ])("rejects an API token that is $kind", async ({ token }) => {
    const response = await context.request
      .get("/identity")
      .set("api-token", token());

    expect(response.status).toBe(401);
    expect(response.text).toBe("Wrong API token");
    expect(httpDoubles.users.findOne).not.toHaveBeenCalled();
  });

  it("rejects a token whose user was deleted", async () => {
    const token = scenario.issueApiToken();
    scenario.users.delete("owner-user");

    const response = await context.request
      .get("/identity")
      .set("api-token", token);

    expect(response.status).toBe(401);
    expect(response.text).toBe("Wrong API token");
  });

  it("records the use at most once an hour", async () => {
    const token = scenario.issueApiToken("owner-user", { _id: "token-a" });

    await context.request.get("/identity").set("api-token", token);

    expect(scenario.apiTokens.get("token-a")?.lastUsedAt).toEqual(new Date());
    expect(httpDoubles.apiTokens.updateOne).toHaveBeenCalledExactlyOnceWith(
      {
        _id: "token-a",
        $or: [
          { lastUsedAt: { $exists: false } },
          { lastUsedAt: { $lt: new Date(Date.now() - 60 * 60 * 1000) } },
        ],
      },
      { $set: { lastUsedAt: new Date() } }
    );
  });

  it("answers even when recording the use fails", async () => {
    const token = scenario.issueApiToken();
    httpDoubles.apiTokens.updateOne.mockRejectedValue(new Error("down"));

    const response = await context.request
      .get("/identity")
      .set("api-token", token);

    expect(response.status).toBe(200);
  });

  it("uses the API identity when both token headers are valid", async () => {
    const token = scenario.issueApiToken("admin-user");

    const response = await context.request
      .get("/identity")
      .set("user-token", userToken())
      .set("api-token", token);

    expect(response.status).toBe(200);
    expect(response.body._id).toBe("admin-user");
  });

  it("rejects an invalid user header even when the API header is valid", async () => {
    const token = scenario.issueApiToken();

    const response = await context.request
      .get("/identity")
      .set("user-token", "invalid")
      .set("api-token", token);

    expect(response.status).toBe(401);
    expect(response.text).toBe("Wrong user token");
    expect(httpDoubles.apiTokens.findOne).not.toHaveBeenCalled();
  });
});
