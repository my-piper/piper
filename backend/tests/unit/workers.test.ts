import "../helpers/job-boundaries";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// the image's entrypoint is `make <target>`, and Swarm services name a target
const MAKEFILE = new URL("../../../devops/docker/Makefile", import.meta.url);

function makefileWorkerIds(): string[] {
  const makefile = readFileSync(MAKEFILE, "utf8");
  return [
    ...makefile.matchAll(/npm run worker -- -w (.+?)(?: -h)?$/gm),
  ].flatMap(([, ids]) => ids.split(/\s+/));
}

describe("workers", () => {
  it("runs only worker ids the Workers map declares from the image Makefile", async () => {
    const ids = makefileWorkerIds();

    const { Workers } = await import("workers");

    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id) => !Workers.has(id))).toEqual([]);
  });

  it("gives every worker id a target in the image Makefile", async () => {
    const ids = makefileWorkerIds();

    const { Workers } = await import("workers");

    expect([...Workers.keys()].filter((id) => !ids.includes(id))).toEqual([]);
  });
});
