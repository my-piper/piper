import type {
  ActiveScope,
  RunningLaunch,
} from "packages/launches/live-state/live-state";
import {
  LaunchSource,
  measureLaunches,
} from "packages/monitoring/launch-gauges";
import { describe, expect, it } from "vitest";

const NOW = Date.parse("2026-11-30T12:00:00Z");

function running(defs: Partial<RunningLaunch>): RunningLaunch {
  return {
    launch: "launch",
    startedAt: NOW,
    activeUntil: NOW,
    heartbeat: true,
    project: "project-a",
    projectTitle: "en=Project A;de=Projekt A",
    pipeline: "Pipeline",
    ...defs,
  };
}

function source(
  launches: RunningLaunch[],
  scopes: ActiveScope[] = []
): LaunchSource {
  return {
    running: async () => launches,
    activeScopes: async () => scopes,
  };
}

describe("launch gauges", () => {
  it("reports nothing running when the index is empty", async () => {
    const gauges = await measureLaunches(source([]), NOW);

    expect(gauges).toEqual({
      running: 0,
      byPipeline: [],
      stalled: 0,
      oldestRunningSeconds: 0,
      scopes: [],
    });
  });

  it("counts the running launches per pipeline and the rest as stalled", async () => {
    const launches = [
      running({ launch: "a" }),
      running({ launch: "b" }),
      running({ launch: "c", pipeline: "Other" }),
      running({ launch: "d", project: "project-b", projectTitle: null }),
      running({ launch: "e", activeUntil: NOW - 300_001, heartbeat: false }),
    ];

    const gauges = await measureLaunches(source(launches), NOW);

    expect(gauges.running).toBe(4);
    expect(gauges.stalled).toBe(1);
    expect(gauges.byPipeline).toEqual([
      {
        project: "project-a",
        projectTitle: "Project A",
        pipeline: "Pipeline",
        running: 2,
      },
      {
        project: "project-a",
        projectTitle: "Project A",
        pipeline: "Other",
        running: 1,
      },
      {
        project: "project-b",
        projectTitle: "",
        pipeline: "Pipeline",
        running: 1,
      },
    ]);
  });

  it("reports the age of the oldest running launch, not of a stalled one", async () => {
    const launches = [
      running({
        launch: "stalled",
        startedAt: NOW - 3_600_000,
        activeUntil: NOW - 600_000,
      }),
      running({ launch: "a", startedAt: NOW - 90_500 }),
      running({ launch: "b", startedAt: NOW - 1000 }),
    ];

    const gauges = await measureLaunches(source(launches), NOW);

    expect(gauges.oldestRunningSeconds).toBe(90.5);
  });

  it("passes the active scopes on", async () => {
    const scopes = [{ scope: "scope-a", maxConcurrent: 2, waiting: 5 }];

    const gauges = await measureLaunches(source([], scopes), NOW);

    expect(gauges.scopes).toEqual(scopes);
  });
});
