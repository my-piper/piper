import { createHttpApp } from "../../helpers/http-app";
import { httpScenario } from "../../helpers/http-scenario";
import { BASE_URL } from "consts/core";
import { beforeEach, describe, expect, it } from "vitest";

let context: Awaited<ReturnType<typeof createHttpApp>>;

beforeEach(async () => {
  httpScenario();
  context = await createHttpApp([() => import("api/legacy-locales")]);
});

describe("links under a locale prefix", () => {
  it.each([
    { from: "/en", to: "/" },
    { from: "/en/", to: "/" },
    { from: "/en?x=1", to: "/?x=1" },
    { from: "/en/projects?x=1", to: "/projects?x=1" },
    { from: "/EN/launches/launch_a", to: "/launches/launch_a" },
    { from: "/ru", to: "/" },
    {
      from: "/ru/projects/project_a?tab=design",
      to: "/projects/project_a?tab=design",
    },
    { from: "/de/projects", to: "/projects" },
    { from: "/pt-br/launches", to: "/launches" },
    { from: "/zh-CN/projects", to: "/projects" },
  ])("redirects $from to $to for good", async ({ from, to }) => {
    const response = await context.request.get(from).redirects(0);

    expect(response.status).toBe(301);
    expect(response.headers["location"]).toBe(BASE_URL + to);
  });

  it.each(["/en//evil.example/x", "/en/\\evil.example/x"])(
    "keeps %s on this site",
    async (from) => {
      const response = await context.request.get(from).redirects(0);

      expect(response.status).toBe(301);
      expect(response.headers["location"]).toBe(`${BASE_URL}/evil.example/x`);
    }
  );

  it("sets no cookie", async () => {
    const response = await context.request
      .get("/de/projects")
      .set("Cookie", "language=de")
      .redirects(0);

    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  it.each(["/english", "/russia", "/design", "/projects/en"])(
    "leaves %s alone",
    async (path) => {
      const response = await context.request.get(path).redirects(0);

      expect(response.status).not.toBe(301);
    }
  );
});
