import { mongo } from "./runtime";
import { pipelineLaunch } from "./fixture";
import { createLogger } from "utils/logger";
import { run } from "packages/launches/launching";
import { saveNodeArtefacts } from "packages/launches/save-node-artefacts";
import { storeLaunchOutput } from "packages/launches/store-launch-output";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

// #827: a job that runs again (a stalled job redelivered, a retry) writes the
// same artefact ids and must not add artefacts
async function startedLaunch() {
  const source = pipelineLaunch();
  source.launchRequest.inclusive = { nodes: [] };
  return run(source);
}

describe("a Launch artefact written again", () => {
  it("keeps one output artefact with its first cursor", async () => {
    const launch = await startedLaunch();
    const id = `artefact-${randomUUID()}`;

    await storeLaunchOutput(launch, "result", '{"run":1}', id);
    const first = (await mongo.launchArtefacts.findOne({ _id: id })) as {
      cursor?: string;
    };
    await storeLaunchOutput(launch, "result", '{"run":2}', id);

    const artefacts = await mongo.launchArtefacts
      .find({ launch: launch._id })
      .toArray();
    const persisted = await mongo.launches.findOne({ _id: launch._id });
    expect(artefacts).toEqual([first]);
    expect(first).toMatchObject({ data: { value: { run: 1 } } });
    expect(persisted).toMatchObject({
      outputs: { result: { _id: id, cursor: first.cursor } },
    });
  });

  it("keeps one artefact per node output", async () => {
    const launch = await startedLaunch();
    const prefix = `artefacts-${randomUUID()}`;
    const logger = createLogger("launch-artefacts-once");

    await saveNodeArtefacts(
      launch,
      "sink_node",
      { result: "[1]" },
      logger,
      prefix
    );
    await saveNodeArtefacts(
      launch,
      "sink_node",
      { result: "[2]" },
      logger,
      prefix
    );

    const artefacts = await mongo.launchArtefacts
      .find({ launch: launch._id })
      .toArray();
    expect(artefacts).toHaveLength(1);
    expect(artefacts[0]).toMatchObject({
      _id: `${prefix}_result`,
      node: "sink_node",
      data: { value: [1] },
    });
  });
});
