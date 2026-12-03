import { describe, expect, it, vi } from "vitest";

// The whole API graph imports these; nothing here calls them, so the real
// modules replace the suite's stand-ins (setup.ts).
vi.mock("app/s3", async (importOriginal) => await importOriginal());
vi.mock("app/io", async (importOriginal) => await importOriginal());

const { default: api } = await import("app/api");
await import("api/routes");

type Layer = {
  route?: { path: string; methods: Record<string, boolean> };
  match(path: string): boolean;
};

// Express 4 keeps the registered layers, in order, on the app's private
// `_router` (Express 5 moves it to `router`); the first test below fails
// rather than passing on an empty list if that changes.
function getRoutes(): Layer[] {
  const stack: Layer[] = (api as unknown as { _router: { stack: Layer[] } })
    ._router.stack;
  return stack.filter(({ route }) => route?.methods.get);
}

const isStatic = (path: string) => !/[:*(]/.test(path);

// Express answers a request with the first route that matches it.
function shadowedRoutes(routes: Layer[]): string[] {
  return routes.flatMap(({ route }, i) => {
    const path = route!.path;
    if (!isStatic(path)) {
      return [];
    }
    const earlier = routes
      .slice(0, i)
      .find((layer) => layer.route!.path !== path && layer.match(path));
    return earlier ? [`${path} is answered by ${earlier.route!.path}`] : [];
  });
}

describe("API route order (#653)", () => {
  it("registers the routes it is asked to check", () => {
    const paths = getRoutes().map(({ route }) => route!.path);

    expect(paths).toContain("/api/projects/stats");
    expect(paths).toContain("/api/projects/:_id");
  });

  it("puts every static GET route before the parameter routes that also match it", () => {
    const routes = getRoutes();

    const shadowed = shadowedRoutes(routes);

    expect(shadowed).toEqual([]);
  });
});
