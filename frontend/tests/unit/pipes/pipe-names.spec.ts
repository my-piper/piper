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

function routedComponents(list: Route[]): Type<unknown>[] {
  return list.flatMap((route) => [
    ...(route.component ? [route.component] : []),
    ...routedComponents(route.children ?? []),
  ]);
}

/** Every pipe a template of the app can reach from the shell and the routes. */
function reachablePipes(): Compiled[] {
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
  for (const component of [AppComponent, ...routedComponents(routes)]) {
    visit(component as Compiled);
  }
  return [...pipes];
}

describe("app pipes", () => {
  it("resolves every pipe name to exactly one pipe", () => {
    const pipes = reachablePipes();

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
