import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";

let root: string;
let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  root = await mkdtemp(join(tmpdir(), "piper-frontend-"));
  await mkdir(join(root, "en"));
  await writeFile(join(root, "en", "chunk-current.js"), "export const a = 1;");
  context = await createHttpApp([
    async () => {
      const { default: api } = await import("app/api");
      const { frontendAssets } = await import("api/frontend-assets");
      api.use(frontendAssets(root));
      // stands in for the app's index.html route in server.ts
      api.get("*", (_req, res) => {
        res.type("html").send("<html></html>");
      });
    },
  ]);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("frontend assets", () => {
  it("serves a built file as JavaScript", async () => {
    const response = await context.request.get("/en/chunk-current.js");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/javascript/);
  });

  it("answers 404 for a chunk of another build instead of the app", async () => {
    const response = await context.request.get("/en/chunk-previous.js");

    expect(response.status).toBe(404);
    expect(response.headers["content-type"]).toMatch(/^text\/plain/);
    expect(response.headers["cache-control"]).toMatch(/no-store/);
  });

  it("leaves app routes to the index route", async () => {
    const response = await context.request.get("/en/projects/project_a");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^text\/html/);
  });

  it("leaves a file-like app route outside the build folders to the app", async () => {
    const response = await context.request.get("/en/users/ops.js");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^text\/html/);
  });

  it("passes on an error of an existing file", async () => {
    const response = await context.request
      .get("/en/chunk-current.js")
      .set("Range", "bytes=1000-");

    expect(response.status).toBe(416);
  });
});
