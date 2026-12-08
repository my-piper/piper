import { vi } from "vitest";
import type { MemoryDeployStore } from "packages/deploy/memory-store";

// One in-memory Deploy store for the whole test file, created before any mock
// factory runs, so suites that reload application modules still share it.
const deployStore: MemoryDeployStore = await vi.hoisted(async () => {
  const { MemoryDeployStore } = await import("packages/deploy/memory-store");
  return new MemoryDeployStore();
});

// The Deploy module keeps Deploys and reads Projects in memory instead of
// Mongo and Redis. Clear `deployStore` between tests.
// Suites reload the application modules, so the store's own ConflictError is
// of an earlier generation than the one the HTTP layer maps to 409: it is
// rethrown as the class of the modules loaded last.
vi.mock("packages/deploy/mongo-redis-store", async () => {
  const current = new Proxy(deployStore, {
    get(store, key) {
      const member = Reflect.get(store, key) as unknown;
      if (typeof member !== "function") {
        return member;
      }
      return async (...args: unknown[]) => {
        try {
          return await member.apply(store, args);
        } catch (error) {
          if (
            error instanceof Error &&
            error.constructor.name === "ConflictError"
          ) {
            const { ConflictError } = await import("types/errors");
            throw new ConflictError(error.message);
          }
          throw error;
        }
      };
    },
  });
  return { deployStore: current };
});

export { deployStore };

/** Stores a version as an earlier deploy left it (`seedVersion`). */
export const seedVersion: MemoryDeployStore["seedVersion"] = (...args) =>
  deployStore.seedVersion(...args);
