import { mongo } from "./runtime";
import { pipelineLaunch } from "./fixture";
import { run } from "packages/launches/launching";
import { storeLaunchOutput } from "packages/launches/store-launch-output";
import { describe, expect, it } from "vitest";

// #815: the output goes into a pipeline update, where MongoDB would parse
// dotted keys and "$" strings as expressions
describe("storing a Launch output", () => {
  it("keeps JSON with dotted keys and $ strings as given", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    const launch = await run(source);
    const value = {
      "...": 1,
      "a.b": { price: "$100" },
      field: "$launchedAt",
    };

    await storeLaunchOutput(launch, "result", JSON.stringify(value));

    const persisted = await mongo.launches.findOne({ _id: launch._id });
    const artefacts = await mongo.launchArtefacts
      .find({ launch: launch._id })
      .toArray();
    expect(persisted).toMatchObject({
      outputs: { result: { data: { value } } },
    });
    expect(artefacts).toHaveLength(1);
    expect(artefacts[0]).toMatchObject({ data: { value } });
  });

  it("keeps the output the Launch Thumbnail (#1133)", async () => {
    const source = pipelineLaunch();
    source.launchRequest.inclusive = { nodes: [] };
    source.pipeline.outputs.get("result").launchThumbnail = true;
    const launch = await run(source);

    await storeLaunchOutput(launch, "result", JSON.stringify({ a: 1 }));

    const persisted = await mongo.launches.findOne({ _id: launch._id });
    expect(persisted).toMatchObject({
      outputs: { result: { launchThumbnail: true, data: { value: { a: 1 } } } },
    });
  });
});
