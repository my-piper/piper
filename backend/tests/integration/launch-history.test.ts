import { mongo } from "./runtime";
import { describeLaunchHistory } from "../helpers/launch-history-contract";
import { mongoHistory } from "packages/launches/history/mongo-store";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

describeLaunchHistory("in Mongo", mongoHistory);

describe("in Mongo: orphaned Nodes", () => {
  it("deletes those archived lately whose Launch is gone", async () => {
    const launch = `orphan-${randomUUID()}`;
    await mongo.launchNodes.insertOne({
      _id: `${launch}:a`,
      launch,
      node: "a",
      archivedAt: new Date(),
    } as { _id: string });

    await mongoHistory.removeOrphanNodes(new Date(Date.now() - 1000));

    expect(await mongoHistory.readNodes(launch)).toEqual([]);
  });
});
