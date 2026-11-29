import {
  jobDoubles,
  resetJobDoubles,
  runJob,
} from "../../helpers/job-boundaries";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

beforeAll(async () => {
  // bound as worker.ts binds it
  const { queues } = await import("app/queues");
  const { updatePackage } = await import("jobs/update-package");
  queues.packages.update.process(updatePackage);
});

beforeEach(() => {
  resetJobDoubles();
});

function fetchedPackage(version: number) {
  return {
    _id: "echo_package",
    version,
    title: "Echo package",
    description: "Echo nodes",
    nodes: {
      echo_node: {
        _id: "echo_node",
        version: 1,
        title: "Echo",
        execution: "rapid",
        script: "export async function run() { return {}; }",
      },
    },
  };
}

function installed(version: number) {
  jobDoubles.mongo.nodePackages.findOne.mockResolvedValue({
    _id: "echo_package",
    version,
  });
}

describe("periodic package update job", () => {
  it("installs a greater version", async () => {
    installed(2);

    await runJob("update_package", { nodePackage: fetchedPackage(3) });

    expect(jobDoubles.mongo.nodes.bulkWrite).toHaveBeenCalledOnce();
    expect(jobDoubles.mongo.nodePackages.updateOne).toHaveBeenCalledWith(
      { _id: "echo_package" },
      { $set: expect.objectContaining({ version: 3 }) },
      { upsert: true }
    );
  });

  it("skips the version already installed without writing", async () => {
    installed(3);

    await runJob("update_package", { nodePackage: fetchedPackage(3) });

    expect(jobDoubles.mongo.nodes.bulkWrite).not.toHaveBeenCalled();
    expect(jobDoubles.mongo.nodePackages.updateOne).not.toHaveBeenCalled();
  });

  it("refuses a lower version", async () => {
    installed(4);

    const update = runJob("update_package", { nodePackage: fetchedPackage(3) });

    await expect(update).rejects.toThrow(
      "Package echo_package already has version 4; publish a greater version"
    );
    expect(jobDoubles.mongo.nodes.bulkWrite).not.toHaveBeenCalled();
    expect(jobDoubles.mongo.nodePackages.updateOne).not.toHaveBeenCalled();
  });

  it("refuses nodes that belong to another package", async () => {
    installed(2);
    jobDoubles.mongo.nodes.find.mockReturnValue({
      toArray: async () => [{ _id: "echo_node", package: "open_router" }],
    });

    const update = runJob("update_package", { nodePackage: fetchedPackage(3) });

    await expect(update).rejects.toThrow("Nodes belong to other packages");
    expect(jobDoubles.mongo.nodes.bulkWrite).not.toHaveBeenCalled();
  });
});
