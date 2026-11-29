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
vi.mock("packages/deploy/mongo-redis-store", () => ({ deployStore }));

export { deployStore };
