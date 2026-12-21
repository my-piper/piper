import * as packages from "consts/packages";
import * as redis from "consts/redis";
import * as liveState from "packages/launches/live-state/keys";
import { describe, expect, it } from "vitest";

// Exports of these modules that are not keys of the main Redis DB.
const NOT_KEYS = new Set([
  "REDIS_SECRET_KEY",
  // a Launch's retention, not a key
  "launchExpired",
  "setLaunchKeepDays",
  // read only until `env move-global-environment` has run (#1055)
  "LEGACY_GLOBAL_ENVIRONMENT_KEY",
]);

function keys(module: Record<string, unknown>) {
  return Object.entries(module)
    .filter(([name]) => !NOT_KEYS.has(name))
    .flatMap(([name, value]) => {
      if (typeof value === "string") {
        return [[name, value]];
      }
      if (typeof value === "function") {
        const args = Array.from({ length: value.length }, (_, i) => `a${i}`);
        return [[name, String(value(...args))]];
      }
      return [];
    });
}

describe("main Redis DB key layout", () => {
  it.each([...keys(redis), ...keys(packages), ...keys(liveState)])(
    "%s contains ':', so no scope id (the bare key of a scope's list) equals it",
    (_name, key) => {
      expect(key).toContain(":");
    }
  );
});
