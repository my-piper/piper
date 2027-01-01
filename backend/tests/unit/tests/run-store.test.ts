import { MemoryTestRunStore } from "packages/tests/memory-run-store";
import { describe } from "vitest";
import { testRunStoreContract } from "../../helpers/test-run-store-contract";

const store = new MemoryTestRunStore();

describe("the in-memory Test Run store", () => {
  testRunStoreContract(store, async () => store.seed());
});
