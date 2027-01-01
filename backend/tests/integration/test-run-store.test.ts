import { mongo } from "./runtime";
import { MongoServerError } from "mongodb";
import { TestRun } from "models/test-run";
import { testRunStore } from "packages/tests/mongo-run-store";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { testRunStoreContract } from "../helpers/test-run-store-contract";

const MIGRATION = join(
  __dirname,
  "../../../migrations/mongo/000046_add_test_runs.up.json"
);

// The real store keeps the contract the unit tests rely on (ADR 0040), with
// the indexes of its migration: one of them allows one run per target.
describe("the Test Run store on MongoDB", () => {
  beforeAll(async () => {
    const [{ indexes }] = JSON.parse(readFileSync(MIGRATION, "utf8"));
    await mongo.testRuns.createIndexes(indexes);
  });

  testRunStoreContract(testRunStore, () => mongo.testRuns.deleteMany({}));

  it("passes on a duplicate key that isn't the target's", async () => {
    const ended = new TestRun({
      _id: "run-1",
      project: "project-a",
      target: "canvas",
      status: "passed",
      results: [],
    });
    await testRunStore.add(ended);

    const adding = testRunStore.add(ended);

    await expect(adding).rejects.toBeInstanceOf(MongoServerError);
  });
});
