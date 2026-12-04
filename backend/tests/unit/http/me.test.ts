import { httpDoubles, storeAuthSettings } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { httpUserFixture, userToken } from "../../fixtures/http";
import bcrypt from "bcrypt";
import { beforeEach, describe, expect, it } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;
let scenario: ReturnType<typeof httpScenario>;

beforeEach(async () => {
  scenario = httpScenario();
  storeAuthSettings({ sso: { issuer: "https://sso.example.test/" } });
  context = await createHttpApp([
    () => import("api/me/get-me"),
    () => import("api/me/change-me-password"),
    () => import("api/me/link-identity"),
    () => import("api/me/unlink-identity"),
    () => import("api/me/update-me"),
  ]);
});

describe("current user", () => {
  it("returns the stored profile without the password hash", async () => {
    const response = await context.request
      .get("/api/me")
      .set("user-token", userToken("admin-user"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      _id: "admin-user",
      prefix: "admin-user",
      email: "admin-user@example.com",
      roles: ["admin"],
      createdAt: "2025-01-01T00:00:00.000Z",
      hasPassword: true,
    });
  });

  it("returns the Deploy prefix a migrated user keeps, not the opaque ID", async () => {
    scenario.users.set(
      "a1b2c3d4e5",
      httpUserFixture("a1b2c3d4e5", [], { prefix: "jane" })
    );

    const response = await context.request
      .get("/api/me")
      .set("user-token", userToken("a1b2c3d4e5"));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ _id: "a1b2c3d4e5", prefix: "jane" });
  });

  it("reports the editor role's legacy name as editor", async () => {
    const response = await context.request
      .get("/api/me")
      .set("user-token", userToken("legacy-editor-user"));

    expect(response.status).toBe(200);
    expect(response.body.roles).toEqual(["editor"]);
  });

  it("rejects anonymous requests", async () => {
    const response = await context.request.get("/api/me");

    expect(response.status).toBe(401);
    expect(response.text).toBe("You aren't logged");
  });
});

describe("display name", () => {
  it("returns the name in the profile", async () => {
    Object.assign(scenario.users.get("owner-user"), { name: "Olivia Owner" });

    const response = await context.request
      .get("/api/me")
      .set("user-token", userToken());

    expect(response.body).toMatchObject({
      _id: "owner-user",
      name: "Olivia Owner",
    });
  });

  it("stores the trimmed name of the signed-in user", async () => {
    httpDoubles.users.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .patch("/api/me")
      .set("user-token", userToken())
      .send({ name: "  Olivia Owner  ", _id: "admin-user" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ _id: "owner-user", name: "Olivia Owner" });
    expect(httpDoubles.users.updateOne).toHaveBeenCalledExactlyOnceWith(
      { _id: "owner-user" },
      { $set: { name: "Olivia Owner" } }
    );
  });

  it.each([
    { name: "Jürgen Müller" },
    { name: "张伟" },
    { name: "Anna-Maria O'Neil Jr." },
    { name: "x".repeat(64) },
  ])("accepts the name $name", async ({ name }) => {
    httpDoubles.users.updateOne.mockResolvedValue({ matchedCount: 1 });

    const response = await context.request
      .patch("/api/me")
      .set("user-token", userToken())
      .send({ name });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ _id: "owner-user", name });
  });

  it.each([
    { reason: "a blank name", body: { name: "   " } },
    { reason: "an empty name", body: { name: "" } },
    { reason: "a missing name", body: {} },
    { reason: "a too long name", body: { name: "x".repeat(65) } },
    { reason: "a newline", body: { name: "Olivia\nOwner" } },
    { reason: "a tab", body: { name: "Olivia\tOwner" } },
    { reason: "a null character", body: { name: "Olivia\u0000" } },
    { reason: "a delete character", body: { name: "Olivia\u007f" } },
  ])("rejects $reason without writing", async ({ body }) => {
    const response = await context.request
      .patch("/api/me")
      .set("user-token", userToken())
      .send(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.users.updateOne).not.toHaveBeenCalled();
  });

  it("requires a signed-in user", async () => {
    const response = await context.request
      .patch("/api/me")
      .send({ name: "Olivia Owner" });

    expect(response.status).toBe(401);
    expect(httpDoubles.users.updateOne).not.toHaveBeenCalled();
  });
});

describe("password change", () => {
  it("stores only a hash of the new password for the current user", async () => {
    const response = await context.request
      .post("/api/me/change-password")
      .set("user-token", userToken())
      .send({ password: "changed-password", _id: "admin-user" });

    expect(response.status).toBe(204);
    const [filter, { $set }] = httpDoubles.users.updateOne.mock.calls[0];
    expect(filter).toEqual({ _id: "owner-user" });
    expect(Object.keys($set)).toEqual(["password"]);
    expect(await bcrypt.compare("changed-password", $set.password)).toBe(true);
  });

  it.each([
    { name: "a short password", body: { password: "short" } },
    { name: "a long password", body: { password: "x".repeat(33) } },
    { name: "a missing password", body: {} },
  ])("rejects $name", async ({ body }) => {
    const response = await context.request
      .post("/api/me/change-password")
      .set("user-token", userToken())
      .send(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.users.updateOne).not.toHaveBeenCalled();
  });

  it("rejects anonymous requests", async () => {
    const response = await context.request
      .post("/api/me/change-password")
      .send({ password: "changed-password" });

    expect(response.status).toBe(401);
    expect(httpDoubles.users.updateOne).not.toHaveBeenCalled();
  });
});

const ISSUER = "https://sso.example.test/";

const IDENTITY = {
  provider: "oidc",
  issuer: ISSUER,
  subject: "sso-subject",
  email: "jane@sso.example.com",
  linkedAt: new Date("2026-01-01T00:00:00.000Z"),
};

describe("connected accounts", () => {
  it("lists identities and reports a missing password", async () => {
    storeAuthSettings({ sso: { enabled: true, issuer: ISSUER } });
    const owner = scenario.users.get("owner-user");
    delete owner.password;
    Object.assign(owner, { identities: [IDENTITY] });

    const response = await context.request
      .get("/api/me")
      .set("user-token", userToken());

    expect(response.body).toMatchObject({
      hasPassword: false,
      identities: [{ ...IDENTITY, linkedAt: "2026-01-01T00:00:00.000Z" }],
    });
  });

  it.each([
    {
      name: "another issuer",
      identity: { ...IDENTITY, issuer: "https://old.test/" },
    },
    { name: "no issuer", identity: { ...IDENTITY, issuer: undefined } },
  ])("leaves out an identity of $name", async ({ identity }) => {
    storeAuthSettings({ sso: { enabled: true, issuer: ISSUER } });
    Object.assign(scenario.users.get("owner-user"), { identities: [identity] });

    const response = await context.request
      .get("/api/me")
      .set("user-token", userToken());

    expect(response.body.identities).toEqual([]);
  });

  it("issues a single-use link ticket as an HttpOnly cookie", async () => {
    storeAuthSettings({ sso: { enabled: true } });

    const response = await context.request
      .post("/api/me/identities/oidc/link")
      .set("user-token", userToken());

    expect(response.status).toBe(204);
    const [cookie] = response.headers["set-cookie"];
    const [, ticket] = cookie.match(
      /^oidc_link=([\w-]{43}); Max-Age=300; Path=\/; .*HttpOnly; SameSite=Lax/
    );
    expect(httpDoubles.redis.setEx).toHaveBeenCalledWith(
      `oidc:link:${ticket}`,
      300,
      "owner-user"
    );
  });

  it("refuses link tickets when SSO is disabled", async () => {
    const response = await context.request
      .post("/api/me/identities/oidc/link")
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual({ code: "sso_disabled" });
    expect(httpDoubles.redis.setEx).not.toHaveBeenCalled();
  });

  it("disconnects an identity when a password remains", async () => {
    Object.assign(scenario.users.get("owner-user"), { identities: [IDENTITY] });

    const response = await context.request
      .delete("/api/me/identities/oidc")
      .set("user-token", userToken());

    expect(response.status).toBe(204);
    expect(httpDoubles.users.updateOne).toHaveBeenCalledWith(
      { _id: "owner-user" },
      { $pull: { identities: { provider: "oidc" } } }
    );
  });

  it("keeps the only way to sign in", async () => {
    const owner = scenario.users.get("owner-user");
    delete owner.password;
    Object.assign(owner, { identities: [IDENTITY] });

    const response = await context.request
      .delete("/api/me/identities/oidc")
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(httpDoubles.users.updateOne).not.toHaveBeenCalled();
  });

  it("answers 404 for an identity that is not connected", async () => {
    const response = await context.request
      .delete("/api/me/identities/oidc")
      .set("user-token", userToken());

    expect(response.status).toBe(404);
  });

  it("refuses to disconnect SSO while password sign-in is off", async () => {
    storeAuthSettings({ password: false, sso: { enabled: true } });
    Object.assign(scenario.users.get("owner-user"), { identities: [IDENTITY] });

    const response = await context.request
      .delete("/api/me/identities/oidc")
      .set("user-token", userToken());

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual({ code: "password_disabled" });
    expect(httpDoubles.users.updateOne).not.toHaveBeenCalled();
  });
});

describe("while password sign-in is off", () => {
  it("refuses to change the password", async () => {
    storeAuthSettings({ password: false, sso: { enabled: true } });

    const response = await context.request
      .post("/api/me/change-password")
      .set("user-token", userToken())
      .send({ password: "new-password" });

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual({ code: "password_disabled" });
    expect(httpDoubles.users.updateOne).not.toHaveBeenCalled();
  });
});
