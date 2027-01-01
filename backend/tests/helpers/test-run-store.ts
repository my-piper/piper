import { vi, type Mock } from "vitest";
import type { MemoryTestRunStore } from "packages/tests/memory-run-store";

export type { StoredTestRun } from "packages/tests/memory-run-store";

// One in-memory Test Run store for the whole test file, created before any mock
// factory runs, so suites that reload application modules still share it. Seed
// it (`testRunStore.seed`) before each test: that also clears it.
const testRunStore: MemoryTestRunStore = await vi.hoisted(async () => {
  const { MemoryTestRunStore } = await import(
    "packages/tests/memory-run-store"
  );
  return new MemoryTestRunStore();
});

vi.mock("packages/tests/mongo-run-store", () => ({ testRunStore }));

export { testRunStore };

/** A Test Case as far as the publish gate reads it. */
export type StoredTestCase = { project: string; updatedAt: Date };

/**
 * `testCases.countDocuments` over the given cases, for the filters the publish
 * gate sends.
 */
export function storeTestCases(count: Mock, ...cases: StoredTestCase[]) {
  count.mockImplementation(async (filter, options) => {
    const found = cases.filter((testCase) =>
      Object.entries(filter).every(([key, expected]) => {
        switch (key) {
          case "project":
            return testCase.project === expected;
          case "updatedAt":
            return testCase.updatedAt > (expected as { $gt: Date }).$gt;
          default:
            throw new Error(`Unexpected testCases filter key ${key}`);
        }
      })
    );
    return Math.min(found.length, options?.limit ?? found.length);
  });
}
