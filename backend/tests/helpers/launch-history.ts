import { vi } from "vitest";
import type { MemoryLaunchHistory } from "packages/launches/history/memory-store";

// One in-memory history for the whole test file. It is created before any mock
// factory runs, so suites that reload application modules still share it.
const history: MemoryLaunchHistory = await vi.hoisted(async () => {
  const { MemoryLaunchHistory } = await import(
    "packages/launches/history/memory-store"
  );
  return new MemoryLaunchHistory();
});

// The Launch history runs on memory instead of Mongo.
vi.mock("packages/launches/history/mongo-store", () => ({
  mongoHistory: history,
}));

/**
 * The Launch history the application uses, to prepare (`seed`) and assert
 * (`stored`, `read`) it. Clear it between tests. Spy on an operation with
 * `vi.spyOn(history, "add")`, e.g. to make it fail.
 */
export { history };
