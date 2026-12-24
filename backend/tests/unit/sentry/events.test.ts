import { randomUUID } from "crypto";
import os from "os";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The real SDK with its transport stubbed: what `send` gets is what would
// leave the process.
async function setup() {
  vi.resetModules();
  vi.stubEnv("SENTRY_DSN", "http://key@sentry.invalid/1");
  vi.stubEnv("SENTRY_NAME", "swarm-3");
  vi.stubEnv("SENTRY_RELEASE", "sha-abc1234");
  process.argv[1] = "/app/backend/worker.ts";
  const { default: sentry } = await import("app/sentry");
  const send = vi
    .spyOn(sentry.getClient()!.getTransport()!, "send")
    .mockResolvedValue({});

  const report = async (request?: object) => {
    sentry.withIsolationScope((scope) => {
      scope.setSDKProcessingMetadata({ request });
      sentry.captureException(new Error("boom"));
    });
    await sentry.flush(1000);
    const [, [[, event]]] = send.mock.calls[0][0] as any;
    return event;
  };

  return { sentry, report };
}

const argv = process.argv[1];

beforeEach(() => () => {
  process.argv[1] = argv;
  vi.unstubAllEnvs();
});

describe("Sentry events", () => {
  it("name the machine, the build, the entrypoint and the container", async () => {
    const { report } = await setup();

    const event = await report();

    expect(event).toMatchObject({
      server_name: "swarm-3",
      release: "sha-abc1234",
      environment: "production",
      tags: { component: "worker", container: os.hostname() },
    });
  });

  it("carry a tag of the global scope in a request's own scope", async () => {
    const { sentry, report } = await setup();
    sentry.getGlobalScope().setTag("workers", "run_launches");

    const event = await report();

    expect(event.tags.workers).toBe("run_launches");
  });

  it("carry only the listed request data", async () => {
    const { report } = await setup();
    // made at run time: the SDK sends the source lines around each stack frame
    const secret = randomUUID();
    const headers = {
      host: "piper.test",
      "user-agent": "browser",
      "content-type": "application/json",
      "content-length": "42",
      "user-token": secret,
      "api-token": secret,
      authorization: `Bearer ${secret}`,
      cookie: `session=${secret}`,
      "x-new-header": secret,
    };

    const event = await report({
      method: "POST",
      url: `/api/login?code=${secret}`,
      originalUrl: `/api/login?code=${secret}`,
      protocol: "https",
      headers,
      body: { password: secret },
    });

    expect(event.request).toEqual({
      method: "POST",
      url: expect.stringMatching(/^https?:\/\/piper\.test\/api\/login$/),
      headers: {
        "user-agent": "browser",
        "content-type": "application/json",
        "content-length": "42",
      },
    });
    expect(JSON.stringify(event)).not.toContain(secret);
  });

  it("carry only the id of the request's user", async () => {
    const { report } = await setup();
    const user = { username: "nick", email: "nick@piper.test" };

    const event = await report({ headers: {}, user });

    expect(event).not.toHaveProperty("user");
  });

  it("keep the id of the signed-in user", async () => {
    const { report } = await setup();

    const event = await report({
      headers: {},
      user: { id: "user-1", username: "nick" },
    });

    expect(event.user).toEqual({ id: "user-1" });
  });

  it("name an outgoing request without its query", async () => {
    const { sentry, report } = await setup();
    const secret = randomUUID();
    sentry.addBreadcrumb({
      type: "http",
      data: {
        url: "https://service.test/run",
        "http.method": "GET",
        "http.query": `?token=${secret}`,
      },
    });

    const event = await report();

    expect(event.breadcrumbs).toMatchObject([
      { data: { url: "https://service.test/run", "http.method": "GET" } },
    ]);
    expect(JSON.stringify(event)).not.toContain(secret);
  });
});
