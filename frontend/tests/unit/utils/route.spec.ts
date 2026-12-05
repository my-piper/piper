import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { routeFlag, routeObject, routeStream } from "src/app/utils/route";

describe("route inputs", () => {
  describe("routeStream", () => {
    it("emits the current value on subscribe, then each change once", () => {
      const source = signal("a");
      const stream = TestBed.runInInjectionContext(() => routeStream(source));
      const seen: string[] = [];

      const subscription = stream.subscribe((v) => seen.push(v));
      TestBed.tick();
      source.set("b");
      TestBed.tick();
      source.set("b");
      TestBed.tick();
      subscription.unsubscribe();
      source.set("c");
      TestBed.tick();

      expect(seen).toEqual(["a", "b"]);
    });

    it("never replays a value older than the one a late subscriber got", () => {
      const source = signal("a");
      const stream = TestBed.runInInjectionContext(() => routeStream(source));
      const early = stream.subscribe();
      TestBed.tick();
      const seen: string[] = [];

      source.set("b");
      const late = stream.subscribe((v) => seen.push(v));
      TestBed.tick();

      expect(seen).toEqual(["b"]);
      early.unsubscribe();
      late.unsubscribe();
    });
  });

  describe("transforms", () => {
    it("reads a matrix param's text as no datum", () => {
      const datum = { _id: "project_a" };

      expect(routeObject(datum)).toBe(datum);
      expect(routeObject("project_a")).toBeUndefined();
      expect(routeObject(null)).toBeUndefined();
    });

    it("counts only a literal true as a route flag", () => {
      expect(routeFlag(true)).toBe(true);
      expect(routeFlag("true")).toBe(false);
      expect(routeFlag(undefined)).toBe(false);
    });
  });
});
