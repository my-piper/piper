import { Type } from "@angular/core";
import { Route } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { routes } from "src/app/app.routes";

// Angular has no public API listing a component's template dependencies, so
// this reads the compiled definitions (re-check after Angular upgrades).
type Dependencies = Type<unknown>[] | (() => Type<unknown>[]) | undefined;
type Compiled = Type<unknown> & {
  ɵcmp?: { dependencies?: Dependencies };
  ɵpipe?: { name: string };
};

/** Every component the routes show, loading the lazy ones. */
async function routedComponents(list: Route[]): Promise<Type<unknown>[]> {
  const found: Type<unknown>[] = [];
  for (const route of list) {
    if (route.component) {
      found.push(route.component);
    }
    if (route.loadComponent) {
      const loaded = await route.loadComponent();
      found.push(
        ("default" in loaded ? loaded.default : loaded) as Type<unknown>,
      );
    }
    found.push(...(await routedComponents(route.children ?? [])));
  }
  return found;
}

/** Every pipe a template of the app can reach from the shell and the routes. */
async function reachablePipes(): Promise<Compiled[]> {
  const seen = new Set<Compiled>();
  const pipes = new Set<Compiled>();
  const visit = (type: Compiled) => {
    if (seen.has(type)) {
      return;
    }
    seen.add(type);
    if (type.ɵpipe) {
      pipes.add(type);
    }
    const dependencies = type.ɵcmp?.dependencies;
    const list =
      typeof dependencies === "function" ? dependencies() : dependencies;
    for (const dependency of (list ?? []).flat(Infinity) as Compiled[]) {
      visit(dependency);
    }
  };
  for (const component of [AppComponent, ...(await routedComponents(routes))]) {
    visit(component as Compiled);
  }
  return [...pipes];
}

describe("app pipes", () => {
  it("resolves every pipe name to exactly one pipe", async () => {
    const pipes = await reachablePipes();

    const classesByName = new Map<string, string[]>();
    for (const pipe of pipes) {
      const name = pipe.ɵpipe!.name;
      classesByName.set(name, [...(classesByName.get(name) ?? []), pipe.name]);
    }
    const duplicates = [...classesByName].filter(
      ([, classes]) => classes.length > 1,
    );

    expect(pipes.length).toBeGreaterThan(20);
    expect(duplicates).toEqual([]);
  });
});
