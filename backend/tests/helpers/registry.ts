import { vi } from "vitest";
import type { MemoryRegistry } from "packages/registry/memory-store";

// One in-memory Package Registry for the whole test file, created before any
// mock factory runs, so suites that reload application modules share it.
const registry: MemoryRegistry = await vi.hoisted(async () => {
  const { MemoryRegistry } = await import("packages/registry/memory-store");
  return new MemoryRegistry();
});

// The Package Registry runs on memory instead of S3.
vi.mock("packages/registry/s3-store", () => ({ s3Store: registry }));

/** The registry the application writes; clear it between tests. */
export { registry };
