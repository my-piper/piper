import {
  history,
  httpDoubles,
  storeAuthSettings,
} from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { storeTestRuns } from "../../helpers/test-run-store";
import { httpScenario } from "../../helpers/http-scenario";
import { fakeOidcIssuer, OIDC_TEST_ISSUER } from "../../helpers/oidc-issuer";
import { HTTP_TEST_TIME, userToken } from "../../fixtures/http";
import {
  decryptSecret,
  encryptSecret,
} from "packages/environment/crypt-environment";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SSO_ON = {
  enabled: true,
  issuer: OIDC_TEST_ISSUER,
  clientId: "piper",
  label: "Authentik",
};

const UPDATE = {
  password: true,
  signup: false,
  ssoCreateAccounts: true,
  sso: { ...SSO_ON, enabled: false },
};

let scenario: ReturnType<typeof httpScenario>;
let context: Awaited<ReturnType<typeof createHttpApp>>;
let issuer: Awaited<ReturnType<typeof fakeOidcIssuer>>;

beforeEach(async () => {
  scenario = httpScenario();
  vi.stubEnv("BASE_URL", "http://piper.test");
  issuer = await fakeOidcIssuer();
  vi.mocked(fetch).mockImplementation(issuer.fetch);
  context = await createHttpApp([() => import("api/settings")]);
});

function put(body: object, user = "admin-user") {
  return context.request
    .put("/api/settings/auth")
    .set("user-token", userToken(user))
    .send(body);
}

function stored() {
  const [[filter, document, options]] =
    httpDoubles.settings.replaceOne.mock.calls;
  return { filter, document, options };
}

/** Links an identity under `issuer`, as the admin check counts it. */
function connectSso(userId: string, issuer = OIDC_TEST_ISSUER) {
  Object.assign(scenario.users.get(userId), {
    identities: [{ provider: "oidc", issuer, subject: "admin-subject" }],
  });
  httpDoubles.users.countDocuments.mockImplementation(async (query) =>
    query._id === userId &&
    query.identities?.$elemMatch?.provider === "oidc" &&
    query.identities.$elemMatch.issuer === issuer
      ? 1
      : 0
  );
}

describe("GET /api/settings/auth", () => {
  it.each([
    { user: undefined, status: 401 },
    { user: "owner-user", status: 400 },
    { user: "editor-user", status: 400 },
  ])("is for admins only: $user", async ({ user, status }) => {
    const request = context.request.get("/api/settings/auth");
    if (user) request.set("user-token", userToken(user));

    const response = await request;

    expect(response.status).toBe(status);
  });

  it("answers the defaults while nothing is stored", async () => {
    const response = await context.request
      .get("/api/settings/auth")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      password: true,
      signup: false,
      ssoCreateAccounts: true,
      sso: {
        enabled: false,
        issuer: "",
        clientId: "",
        clientSecretSet: false,
        label: "SSO",
      },
      redirectUri: "http://piper.test/oauth/oidc/callback",
      lockout: { ssoOnly: 0, passwordOnly: 0, ssoLinked: 0, ssoStale: 0 },
    });
  });

  it("tells only whether the client secret is set", async () => {
    storeAuthSettings({
      sso: { ...SSO_ON, clientSecret: encryptSecret("client-secret") },
      updatedAt: HTTP_TEST_TIME,
      updatedBy: "admin-user",
    });
    httpDoubles.usersCursor.toArray.mockResolvedValue([
      { _id: "admin-user", name: "Ada" },
    ]);

    const response = await context.request
      .get("/api/settings/auth")
      .set("user-token", userToken("admin-user"));

    expect(response.body.sso).toEqual({ ...SSO_ON, clientSecretSet: true });
    expect(JSON.stringify(response.body)).not.toContain('clientSecret"');
    expect(response.body).toMatchObject({
      updatedAt: HTTP_TEST_TIME.toISOString(),
      updatedBy: { _id: "admin-user", name: "Ada" },
    });
  });

  it("counts the users each switch-off would lock out", async () => {
    storeAuthSettings({ sso: SSO_ON });
    const current = {
      $elemMatch: { provider: "oidc", issuer: OIDC_TEST_ISSUER },
    };
    const counts = new Map([
      [
        JSON.stringify({ password: { $in: [null, ""] }, identities: current }),
        3,
      ],
      [
        JSON.stringify({
          password: { $nin: [null, ""] },
          identities: { $not: current },
        }),
        5,
      ],
      [JSON.stringify({ identities: current }), 7],
      [
        JSON.stringify({
          "identities.provider": "oidc",
          identities: { $not: current },
        }),
        2,
      ],
    ]);
    httpDoubles.users.countDocuments.mockImplementation(
      async (query) => counts.get(JSON.stringify(query)) ?? -1
    );

    const response = await context.request
      .get("/api/settings/auth")
      .set("user-token", userToken("admin-user"));

    expect(response.body.lockout).toEqual({
      ssoOnly: 3,
      passwordOnly: 5,
      ssoLinked: 7,
      ssoStale: 2,
    });
  });
});

describe("PUT /api/settings/auth", () => {
  it("is for admins only", async () => {
    const response = await put(UPDATE, "owner-user");

    expect(response.status).toBe(400);
    expect(httpDoubles.settings.replaceOne).not.toHaveBeenCalled();
  });

  it("stores the secret encrypted and tells every process", async () => {
    const response = await put({
      ...UPDATE,
      sso: { ...SSO_ON, clientSecret: "client-secret" },
    });

    expect(response.status).toBe(200);
    const { filter, document, options } = stored();
    expect(filter).toEqual({ _id: "auth" });
    expect(options).toEqual({ upsert: true });
    expect(document).toMatchObject({
      _id: "auth",
      password: true,
      sso: { ...SSO_ON },
      updatedAt: HTTP_TEST_TIME,
      updatedBy: "admin-user",
    });
    expect(document.sso.clientSecret).not.toBe("client-secret");
    expect(decryptSecret(document.sso.clientSecret)).toBe("client-secret");
    expect(httpDoubles.redis.publish).toHaveBeenCalledWith(
      "settings:changed",
      "auth"
    );
    expect(response.body.sso.clientSecretSet).toBe(true);
    expect(JSON.stringify(response.body)).not.toContain("client-secret");
  });

  it("keeps the stored secret when none is sent", async () => {
    const secret = encryptSecret("client-secret");
    storeAuthSettings({ sso: { ...SSO_ON, clientSecret: secret } });

    const response = await put({ ...UPDATE, sso: { ...SSO_ON, label: "" } });

    expect(response.status).toBe(200);
    expect(stored().document.sso).toEqual({
      ...SSO_ON,
      clientSecret: secret,
      label: "SSO",
    });
    // nothing about the client changed, so no discovery
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the new settings at once in this process", async () => {
    context = await createHttpApp([
      () => import("api/settings"),
      () => import("api/users/login"),
    ]);
    connectSso("admin-user");
    httpDoubles.settings.replaceOne.mockImplementation(async (_, document) =>
      httpDoubles.settings.findOne.mockResolvedValue(document)
    );
    await context.request
      .post("/api/login")
      .send({ identity: "owner-user", password: "wrong-password" });

    await put({
      ...UPDATE,
      password: false,
      sso: { ...SSO_ON, clientSecret: "client-secret" },
    });
    const response = await context.request
      .post("/api/login")
      .send({ identity: "owner-user", password: "wrong-password" });

    expect(response.body.details).toEqual({ code: "password_disabled" });
  });

  it.each([
    {
      name: "both methods off",
      body: { ...UPDATE, password: false },
      code: "no_sign_in_method",
    },
    {
      name: "password off for an admin without SSO",
      body: {
        ...UPDATE,
        password: false,
        sso: { ...SSO_ON, clientSecret: "client-secret" },
      },
      code: "admin_without_sso",
    },
    {
      name: "SSO without a client secret",
      body: { ...UPDATE, sso: SSO_ON },
      code: "sso_incomplete",
    },
    {
      name: "SSO without an issuer",
      body: {
        ...UPDATE,
        sso: { ...SSO_ON, issuer: " ", clientSecret: "client-secret" },
      },
      code: "sso_incomplete",
    },
  ])("refuses $name", async ({ body, code }) => {
    const response = await put(body);

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual({ code });
    expect(httpDoubles.settings.replaceOne).not.toHaveBeenCalled();
    expect(httpDoubles.redis.publish).not.toHaveBeenCalled();
  });

  it("turns password off for an admin with a connected identity", async () => {
    connectSso("admin-user");

    const response = await put({
      ...UPDATE,
      password: false,
      sso: { ...SSO_ON, clientSecret: "client-secret" },
    });

    expect(response.status).toBe(200);
    expect(stored().document.password).toBe(false);
  });

  it("refuses password off when the admin's identity is of another issuer", async () => {
    connectSso("admin-user", "https://old.example.test/");

    const response = await put({
      ...UPDATE,
      password: false,
      sso: { ...SSO_ON, clientSecret: "client-secret" },
    });

    expect(response.body.details).toEqual({ code: "admin_without_sso" });
    expect(httpDoubles.settings.replaceOne).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "turning SSO on",
      current: { sso: { ...SSO_ON, enabled: false } },
      sso: { ...SSO_ON, clientSecret: "client-secret" },
    },
    {
      name: "changing the issuer",
      current: {
        sso: {
          ...SSO_ON,
          issuer: "https://old.example.test/",
          clientSecret: encryptSecret("client-secret"),
        },
      },
      sso: SSO_ON,
    },
    {
      name: "changing the client while SSO is off",
      current: { sso: { ...SSO_ON, enabled: false, clientId: "old" } },
      sso: { ...SSO_ON, enabled: false },
    },
  ])("refuses $name when discovery fails", async ({ current, sso }) => {
    storeAuthSettings(current);
    vi.mocked(fetch).mockRejectedValue(new Error("provider down"));

    const response = await put({ ...UPDATE, sso });

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual({ code: "sso_discovery_failed" });
    expect(httpDoubles.settings.replaceOne).not.toHaveBeenCalled();
  });

  it("turns SSO on when discovery works", async () => {
    const response = await put({
      ...UPDATE,
      sso: { ...SSO_ON, clientSecret: "client-secret" },
    });

    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledWith(
      `${OIDC_TEST_ISSUER}.well-known/openid-configuration`,
      expect.anything()
    );
  });

  it.each([
    { name: "no SSO section", body: { password: true, signup: false } },
    { name: "a missing switch", body: { ...UPDATE, password: undefined } },
  ])("validates $name", async ({ body }) => {
    const response = await put(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.settings.replaceOne).not.toHaveBeenCalled();
  });
});

describe("POST /api/settings/auth/test-connection", () => {
  function test(body: object, user = "admin-user") {
    return context.request
      .post("/api/settings/auth/test-connection")
      .set("user-token", userToken(user))
      .send(body);
  }

  it("is for admins only", async () => {
    const response = await test(SSO_ON, "owner-user");

    expect(response.status).toBe(400);
  });

  it("reports the issuer that discovery found", async () => {
    const response = await test({
      issuer: OIDC_TEST_ISSUER,
      clientId: "piper",
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, issuer: OIDC_TEST_ISSUER });
  });

  it("reports why discovery failed", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("provider down"));

    const response = await test({
      issuer: OIDC_TEST_ISSUER,
      clientId: "piper",
      clientSecret: "client-secret",
    });

    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(false);
    expect(response.body.error).toEqual(expect.any(String));
    expect(httpDoubles.settings.replaceOne).not.toHaveBeenCalled();
  });
});

function endedTestRuns(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    _id: `run-${i + 1}`,
    project: "project-http",
    target: "canvas",
    full: true,
    status: "passed",
    results: [],
  }));
}

// Launches as they are `daysOld` days before now, one for each
function seedLaunches(status: string | undefined, ...daysOld: number[]) {
  history.seed(
    ...daysOld.map((days) => ({
      _id: `launch-${status}-${days}`,
      status,
      launchedAt: new Date(HTTP_TEST_TIME.getTime() - days * 86_400_000),
    }))
  );
}

describe("GET /api/settings/launches", () => {
  it.each([
    { user: undefined, status: 401 },
    { user: "owner-user", status: 400 },
    { user: "editor-user", status: 400 },
  ])("is for admins only: $user", async ({ user, status }) => {
    const count = vi.spyOn(history, "countEndedBefore");
    const request = context.request.get("/api/settings/launches");
    if (user) request.set("user-token", userToken(user));

    const response = await request;

    expect(response.status).toBe(status);
    expect(count).not.toHaveBeenCalled();
  });

  it("answers the stored days with the Launches a cleanup would delete", async () => {
    httpDoubles.settings.findOne.mockResolvedValue({
      _id: "launches",
      keepDays: 14,
      updatedAt: HTTP_TEST_TIME,
      updatedBy: "admin-user",
    });
    seedLaunches("done", 1, 13, 15, 20);
    seedLaunches("error", 16);
    seedLaunches(undefined, 30);

    const response = await context.request
      .get("/api/settings/launches")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      keepDays: 14,
      deletable: 3,
      updatedAt: HTTP_TEST_TIME.toISOString(),
      updatedBy: { _id: "admin-user" },
    });
  });

  it("answers the default while nothing is stored", async () => {
    const response = await context.request
      .get("/api/settings/launches")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ keepDays: 7, deletable: 0 });
  });

  it("counts for the days in the query", async () => {
    seedLaunches("done", 1, 3, 5);

    const response = await context.request
      .get("/api/settings/launches?keepDays=2")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ keepDays: 7, deletable: 2 });
  });

  it.each([
    { query: "", deletableTestRuns: 1 },
    { query: "?keepTestRuns=1", deletableTestRuns: 3 },
    { query: "?keepTestRuns=50", deletableTestRuns: 0 },
  ])(
    "counts $deletableTestRuns Test Runs for GET $query",
    async ({ query, deletableTestRuns }) => {
      httpDoubles.settings.findOne.mockResolvedValue({
        _id: "launches",
        keepDays: 7,
        keepTestRuns: 3,
      });
      storeTestRuns(httpDoubles.testRuns, ...endedTestRuns(4));

      const response = await context.request
        .get(`/api/settings/launches${query}`)
        .set("user-token", userToken("admin-user"));

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        keepTestRuns: 3,
        deletableTestRuns,
      });
    }
  );

  it.each([{ value: "0" }, { value: "51" }, { value: "1.5" }, { value: "x" }])(
    "rejects ?keepTestRuns=$value",
    async ({ value }) => {
      const response = await context.request
        .get(`/api/settings/launches?keepTestRuns=${value}`)
        .set("user-token", userToken("admin-user"));

      expect(response.status).toBe(400);
      expect(httpDoubles.testRuns.aggregate).not.toHaveBeenCalled();
    }
  );

  it.each([{ keepDays: "0" }, { keepDays: "91" }, { keepDays: "x" }])(
    "rejects ?keepDays=$keepDays",
    async ({ keepDays }) => {
      const count = vi.spyOn(history, "countEndedBefore");

      const response = await context.request
        .get(`/api/settings/launches?keepDays=${keepDays}`)
        .set("user-token", userToken("admin-user"));

      expect(response.status).toBe(400);
      expect(count).not.toHaveBeenCalled();
    }
  );
});

describe("PUT /api/settings/launches", () => {
  function putLaunches(body: object, user = "admin-user") {
    return context.request
      .put("/api/settings/launches")
      .set("user-token", userToken(user))
      .send(body);
  }

  it("is for admins only", async () => {
    const response = await putLaunches({ keepDays: 3 }, "owner-user");

    expect(response.status).toBe(400);
    expect(httpDoubles.settings.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it("stores the days, tells every process and answers the view", async () => {
    seedLaunches("done", 2, 4, 5, 6, 8);

    const response = await putLaunches({ keepDays: 3 });

    expect(response.status).toBe(200);
    expect(httpDoubles.settings.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: "launches" },
      {
        $set: {
          keepDays: 3,
          updatedAt: HTTP_TEST_TIME,
          updatedBy: "admin-user",
        },
      },
      { upsert: true, returnDocument: "before" }
    );
    expect(httpDoubles.redis.publish).toHaveBeenCalledWith(
      "settings:changed",
      "launches"
    );
    expect(response.body).toMatchObject({
      keepDays: 3,
      deletable: 4,
      updatedBy: { _id: "admin-user" },
    });
  });

  it.each([
    { body: { keepDays: 0 } },
    { body: { keepDays: 91 } },
    { body: { keepDays: 2.5 } },
    { body: { keepDays: "x" } },
    { body: {} },
    { body: { keepDays: 3, keepTestRuns: 0 } },
    { body: { keepDays: 3, keepTestRuns: 51 } },
    { body: { keepDays: 3, keepTestRuns: 1.5 } },
    { body: { keepDays: 3, keepTestRuns: "x" } },
  ])("rejects $body", async ({ body }) => {
    const response = await putLaunches(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.settings.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each([
    { body: { keepDays: 3, keepTestRuns: 1 }, keepTestRuns: 1, left: 1 },
    { body: { keepDays: 3, keepTestRuns: 50 }, keepTestRuns: 50, left: 4 },
    { body: { keepDays: 3 }, keepTestRuns: 3, left: 4 },
  ])(
    "stores $keepTestRuns Test Runs for $body and leaves $left",
    async ({ body, keepTestRuns, left }) => {
      httpDoubles.settings.findOne.mockResolvedValue({
        _id: "launches",
        keepDays: 7,
        keepTestRuns: 3,
      });
      const runs = storeTestRuns(httpDoubles.testRuns, ...endedTestRuns(4));

      const response = await putLaunches(body);

      expect(response.status).toBe(200);
      expect(response.body.keepTestRuns).toBe(keepTestRuns);
      const [[, { $set }]] = httpDoubles.settings.findOneAndUpdate.mock.calls;
      expect($set.keepTestRuns).toBe(
        (body as { keepTestRuns?: number }).keepTestRuns
      );
      expect(runs.size).toBe(left);
    }
  );
});
