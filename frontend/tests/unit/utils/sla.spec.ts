import { LaunchRun } from "src/models/launch-run";
import { SlaStats } from "src/models/project-stats";
import { formatSla, overSlaMs, slaPercent } from "src/utils/sla";
import { toInstance } from "src/utils/models";

describe("the SLA of a Project (#1180)", () => {
  it.each([
    [1, "1s"],
    [45, "45s"],
    [120, "2m"],
    [90, "1m 30s"],
    [3600, "1h"],
    [3630, "1h 30s"],
    [86400, "24h"],
  ])("shows %i seconds as %s", (seconds, text) => {
    expect(formatSla(seconds)).toBe(text);
  });

  it.each([
    { launches: 0, breaches: 0, percent: null },
    { launches: 4, breaches: 0, percent: 100 },
    { launches: 4, breaches: 1, percent: 75 },
    { launches: 1000, breaches: 1, percent: 99 },
    { launches: 2, breaches: 2, percent: 0 },
  ])(
    "counts $breaches of $launches over it as $percent%",
    ({ launches, breaches, percent }) => {
      const sla = toInstance({ seconds: 60, launches, breaches }, SlaStats);

      expect(slaPercent(sla)).toBe(percent);
    },
  );

  function run(overrides: object = {}) {
    return toInstance(
      { status: "done", deploy: "owner/api", durationMs: 190000, ...overrides },
      LaunchRun,
    );
  }

  it("tells how far a Launch ran over it", () => {
    expect(overSlaMs(run(), 120)).toBe(70000);
  });

  it.each([
    { kind: "as long as the SLA", over: { durationMs: 120000 }, sla: 120 },
    { kind: "failed", over: { status: "error" }, sla: 120 },
    { kind: "interrupted", over: { status: "interrupted" }, sla: 120 },
    { kind: "of the Playground", over: { deploy: "" }, sla: 120 },
    { kind: "of a Project without one", over: {}, sla: undefined },
  ])("finds no breach in a Launch $kind", ({ over, sla }) => {
    expect(overSlaMs(run(over), sla)).toBeNull();
  });

  it("finds none before the run is recorded", () => {
    expect(overSlaMs(null, 120)).toBeNull();
  });
});
