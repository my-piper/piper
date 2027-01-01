import { Launch } from "src/models/launch";
import { RunScope } from "src/models/run-scope";
import { isOwnRun, launchSource } from "src/utils/launch-source";

describe("launchSource", () => {
  it("reads a Launch with a parent as a Child Launch", () => {
    const launch = { parent: "launch_parent", comment: "Child of launch X" };

    const source = launchSource(launch);

    expect(source).toBe("child");
  });

  it("reads a Deploy call by its run scope, whatever its comment", () => {
    const launch = {
      scope: new RunScope({ id: "scope_a" }),
      comment: "Nightly import",
    };

    const source = launchSource(launch);

    expect(source).toBe("api");
  });

  it("reads a Deploy call without a scope by its default comment", () => {
    const launch = { comment: "API call from 10.0.0.1" };

    const source = launchSource(launch);

    expect(source).toBe("api");
  });

  it("reads everything else as started from the canvas", () => {
    const launch = { comment: "UI call" };

    const source = launchSource(launch);

    expect(source).toBe("ui");
  });
});

describe("isOwnRun", () => {
  const OWN = { project: { _id: "project_a" } } as Launch;

  it.each([
    { kind: "the Project's own run", launch: OWN, own: true },
    { kind: "a run without a Project", launch: {} as Launch, own: false },
    {
      kind: "a test",
      launch: { ...OWN, calledVia: "test" } as Launch,
      own: false,
    },
    {
      kind: "a call of a Deploy",
      launch: { ...OWN, deploy: {} } as Launch,
      own: false,
    },
    {
      kind: "a Child Launch",
      launch: { ...OWN, parentNode: "node_a" } as unknown as Launch,
      own: false,
    },
  ])("is $own for $kind", ({ launch, own }) => {
    const result = isOwnRun(launch);

    expect(result).toBe(own);
  });
});
