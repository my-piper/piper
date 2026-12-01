import { httpDoubles, storeAuthSettings } from "../../helpers/http-boundaries";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { HTTP_TEST_SECRET, HTTP_TEST_TIME } from "../../fixtures/http";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it, vi } from "vitest";

const CODE_KEY = "confirmation-code:new@example.com";
const signup = {
  email: "new@example.com",
  name: "New User",
  password: "new-password",
  code: "123456",
};

let scenario: ReturnType<typeof httpScenario>;

beforeEach(() => {
  scenario = httpScenario();
  storeAuthSettings({ signup: true });
  scenario.redisResponses.set(CODE_KEY, "123456");
  httpDoubles.axios.mockResolvedValue({ data: { status: "VALID" } });
});

async function signupApp() {
  return createHttpApp([() => import("api/users/signup")]);
}

describe("signup", () => {
  it("creates a user with a hashed password and returns a user token", async () => {
    const context = await signupApp();

    const response = await context.request.post("/api/signup").send(signup);

    expect(response.status).toBe(200);
    expect(jwt.verify(response.body.token, HTTP_TEST_SECRET)).toMatchObject({
      _id: "http-generated-id",
      email: "new@example.com",
    });
    const [document] = httpDoubles.users.insertOne.mock.calls[0];
    expect(document).toMatchObject({
      _id: "http-generated-id",
      prefix: "http-generated-id",
      name: "New User",
      email: "new@example.com",
      createdAt: HTTP_TEST_TIME,
      cursor: "http-generated-cursor",
    });
    expect(await bcrypt.compare("new-password", document.password)).toBe(true);
    expect(httpDoubles.axios).toHaveBeenCalledWith(
      expect.objectContaining({ params: { email: "new@example.com" } })
    );
  });

  it("does not expose the password hash in the response or token", async () => {
    const context = await signupApp();

    const response = await context.request.post("/api/signup").send(signup);

    expect(response.body.user).not.toHaveProperty("password");
    expect(jwt.decode(response.body.token)).not.toHaveProperty("password");
  });

  it.each([
    { name: "a wrong code", body: { ...signup, code: "000000" } },
    { name: "a missing code", body: { ...signup, code: undefined } },
  ])("rejects $name before verifying the email", async ({ body }) => {
    const context = await signupApp();

    const response = await context.request.post("/api/signup").send(body);

    expect(response.status).toBe(400);
    expect(response.text).toBe("Wrong confirmation code");
    expect(httpDoubles.axios).not.toHaveBeenCalled();
    expect(httpDoubles.users.insertOne).not.toHaveBeenCalled();
  });

  it("requires a confirmation code to have been sent", async () => {
    scenario.redisResponses.delete(CODE_KEY);
    const context = await signupApp();

    const response = await context.request
      .post("/api/signup")
      .send({ ...signup, code: null });

    expect(response.status).toBe(400);
    expect(httpDoubles.users.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "a plus address",
      email: "new+alias@example.com",
      verifier: "VALID",
    },
    {
      name: "an undeliverable address",
      email: "new@example.com",
      verifier: "INVALID",
    },
  ])("rejects $name", async ({ email, verifier }) => {
    scenario.redisResponses.set(`confirmation-code:${email}`, "123456");
    httpDoubles.axios.mockResolvedValue({ data: { status: verifier } });
    const context = await signupApp();

    const response = await context.request
      .post("/api/signup")
      .send({ ...signup, email });

    expect(response.status).toBe(400);
    expect(response.text).toBe("Try another email");
    expect(httpDoubles.users.insertOne).not.toHaveBeenCalled();
  });

  it.each([
    { name: "a missing name", body: { ...signup, name: undefined } },
    { name: "a blank name", body: { ...signup, name: "   " } },
    { name: "a too long name", body: { ...signup, name: "x".repeat(65) } },
    { name: "an invalid email", body: { ...signup, email: "not-an-email" } },
  ])("validates $name before reading the code", async ({ body }) => {
    const context = await signupApp();

    const response = await context.request.post("/api/signup").send(body);

    expect(response.status).toBe(400);
    expect(httpDoubles.redis.get).not.toHaveBeenCalled();
  });

  it("ignores a login, ID or prefix in the request", async () => {
    const context = await signupApp();

    const response = await context.request
      .post("/api/signup")
      .send({ ...signup, login: "chosen", _id: "chosen", prefix: "chosen" });
    const [document] = httpDoubles.users.insertOne.mock.calls[0];

    expect(response.status).toBe(200);
    expect(document).toMatchObject({
      _id: "http-generated-id",
      prefix: "http-generated-id",
    });
  });

  it("reports an existing user", async () => {
    httpDoubles.users.insertOne.mockRejectedValue({ code: 11000 });
    const context = await signupApp();

    const response = await context.request.post("/api/signup").send(signup);

    expect(response.status).toBe(400);
    expect(response.text).toBe("User exists");
  });

  it.each([
    {
      settings: { signup: false },
      code: "signup_disabled",
      message: "Signup has been disabled",
    },
    {
      settings: { signup: true, password: false, sso: { enabled: true } },
      code: "password_disabled",
      message: "Password sign-in is disabled",
    },
  ])("is rejected with $code", async ({ settings, code, message }) => {
    storeAuthSettings(settings);
    const context = await signupApp();

    const response = await context.request.post("/api/signup").send(signup);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ message, details: { code } });
    expect(httpDoubles.users.insertOne).not.toHaveBeenCalled();
  });

  it("refuses to send a code while password sign-in is off", async () => {
    storeAuthSettings({
      signup: true,
      password: false,
      sso: { enabled: true },
    });
    const context = await signupApp();

    const response = await context.request
      .post("/api/signup/confirm")
      .send({ email: "new@example.com" });

    expect(response.status).toBe(400);
    expect(response.body.details).toEqual({ code: "password_disabled" });
    expect(httpDoubles.sendEmail).not.toHaveBeenCalled();
  });
});

describe("signup email confirmation", () => {
  it("stores a short-lived code and emails it", async () => {
    const context = await signupApp();

    const response = await context.request
      .post("/api/signup/confirm")
      .send({ email: "new@example.com" });

    expect(response.status).toBe(204);
    expect(httpDoubles.redis.setEx).toHaveBeenCalledExactlyOnceWith(
      CODE_KEY,
      300,
      "http-generated-id"
    );
    expect(httpDoubles.sendEmail).toHaveBeenCalledExactlyOnceWith(
      "new@example.com",
      "Your code",
      expect.stringContaining("http-generated-id")
    );
    expect(httpDoubles.axios).not.toHaveBeenCalled();
  });

  it("verifies the captcha with the client IP when required", async () => {
    vi.stubEnv("CAPTCHA_REQUIRED", "yes");
    vi.stubEnv("CAPTCHA_SECRET", "captcha-secret");
    httpDoubles.axios.mockResolvedValue({ data: { success: true } });
    const context = await signupApp();

    const response = await context.request
      .post("/api/signup/confirm")
      .set("cf-connecting-ip", "192.0.2.10")
      .send({ email: "new@example.com", captcha: "captcha-response" });
    const [{ url, data }] = httpDoubles.axios.mock.calls[0];

    expect(response.status).toBe(204);
    expect(url).toBe("https://hcaptcha.com/siteverify");
    expect(Object.fromEntries(data)).toEqual({
      response: "captcha-response",
      secret: "captcha-secret",
      remoteip: "192.0.2.10",
    });
    expect(httpDoubles.sendEmail).toHaveBeenCalledOnce();
  });

  it.each([
    {
      name: "a failed captcha",
      verify: () =>
        httpDoubles.axios.mockResolvedValue({ data: { success: false } }),
      message: "Wrong captcha",
    },
    {
      name: "an unavailable captcha service",
      verify: () => httpDoubles.axios.mockRejectedValue(new Error("offline")),
      message: "Can't check captcha",
    },
  ])("rejects $name without sending a code", async ({ verify, message }) => {
    vi.stubEnv("CAPTCHA_REQUIRED", "yes");
    verify();
    const context = await signupApp();

    const response = await context.request
      .post("/api/signup/confirm")
      .send({ email: "new@example.com", captcha: "captcha-response" });

    expect(response.status).toBe(400);
    expect(response.text).toBe(message);
    expect(httpDoubles.redis.setEx).not.toHaveBeenCalled();
    expect(httpDoubles.sendEmail).not.toHaveBeenCalled();
  });

  it("validates the email address", async () => {
    const context = await signupApp();

    const response = await context.request
      .post("/api/signup/confirm")
      .send({ email: "not-an-email" });

    expect(response.status).toBe(400);
    expect(httpDoubles.sendEmail).not.toHaveBeenCalled();
  });
});
