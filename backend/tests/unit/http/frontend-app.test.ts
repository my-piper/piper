import { BASE_URL } from "consts/core";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";

const INDEX = "<html><script>window.PRERENDER = {};</script></html>";

let root: string;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  root = await mkdtemp(join(tmpdir(), "piper-frontend-"));
  await writeFile(join(root, "index.html"), INDEX);
  await writeFile(join(root, "main-abc.js"), "export const a = 1;");
  // the routes in the order server.ts mounts them
  context = await createHttpApp([
    () => import("api/legacy-locales"),
    async () => {
      const { default: api } = await import("app/api");
      const { frontendAssets } = await import("api/frontend-assets");
      const { frontendApp } = await import("api/frontend-app");
      api.get("/api/known", (_req, res) => {
        res.json({ ok: true });
      });
      api.use(frontendAssets(root));
      api.use(
        frontendApp(root, async () => ({ config: { label: "</script>" } }))
      );
    },
  ]);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("the app at the root", () => {
  it.each(["/", "/projects/project_a", "/launches/launch_a?x=1", "/login"])(
    "answers %s with the app's page",
    async (path) => {
      const response = await context.request.get(path).redirects(0);

      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toMatch(/^text\/html/);
      expect(response.headers["cache-control"]).toMatch(/no-store/);
      expect(response.headers["content-security-policy"]).toBeDefined();
    }
  );

  it("injects the runtime config, unable to close the script", async () => {
    const response = await context.request.get("/projects");

    expect(response.text).toBe(
      '<html><script>window.PRERENDER = {"config":{"label":"\\u003c/script>"}}</script></html>'
    );
  });

  it("redirects a locale prefix before the app answers", async () => {
    const response = await context.request.get("/en/projects?x=1").redirects(0);

    expect(response.status).toBe(301);
    expect(response.headers["location"]).toBe(`${BASE_URL}/projects?x=1`);
  });

  it("serves a built file", async () => {
    const response = await context.request.get("/main-abc.js");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/javascript/);
  });

  it("answers 404 for a missing chunk at the root", async () => {
    const response = await context.request.get("/chunk-missing.js");

    expect(response.status).toBe(404);
  });

  it("leaves API routes to the API", async () => {
    const response = await context.request.get("/api/known");

    expect(response.body).toEqual({ ok: true });
  });

  it.each([
    "/api/does-not-exist",
    "/API/projects",
    "/oauth/oidc",
    "/socket.io/",
    "/mcp",
    "/mcp/deploy",
    "/storage/file",
    "/xyz/insecure/x",
    "/livez",
    "/readyz",
    "/health/deep",
    "/metrics",
  ])("answers a plain 404 for the reserved %s", async (path) => {
    const response = await context.request.get(path).redirects(0);

    expect(response.status).toBe(404);
    expect(response.headers["content-type"]).toMatch(/^text\/plain/);
  });

  it("leaves other methods alone", async () => {
    const response = await context.request.post("/projects");

    expect(response.status).toBe(404);
    expect(response.text).not.toContain("PRERENDER");
  });
});
