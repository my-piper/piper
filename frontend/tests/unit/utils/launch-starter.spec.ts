import { BehaviorSubject, Observable, Subject } from "rxjs";
import { Launch } from "src/models/launch";
import { LaunchRequest } from "src/models/launch-request";
import { LaunchRun } from "src/models/launch-run";
import type { SaveStatus } from "src/services/project.manager";
import {
  LaunchRuns,
  LaunchStarter,
  nodeRequest,
  pipelineRequest,
  ProjectLaunches,
  ProjectNotSavedError,
  ProjectSaves,
  RUN_RETRY_DELAYS,
  RunClock,
} from "src/utils/launch-starter";
import { toInstance, toPlain } from "src/utils/models";
import { launch } from "../../fixtures/models";
import { LAUNCH_ID, PROJECT_A_ID } from "../../fixtures/plain";

/** A save-status stream the test drives; `kick()` only records the call. */
function fakeSaves(status: SaveStatus | null = null) {
  const saves = {
    statusChanges: new BehaviorSubject<SaveStatus | null>(status),
    kicks: 0,
    kick: (): void => {
      saves.kicks++;
    },
  };
  return saves satisfies ProjectSaves;
}

/** Records each posted launch; the test answers it through `answers`. */
function fakeLaunches() {
  const launches = {
    posted: [] as { project: string; request: object }[],
    answers: [] as Subject<Launch>[],
    launch: (project: string, request: LaunchRequest): Observable<Launch> => {
      launches.posted.push({ project, request: toPlain(request) });
      const answer = new Subject<Launch>();
      launches.answers.push(answer);
      return answer;
    },
  };
  return launches satisfies ProjectLaunches;
}

/** Follows what an Observable does: its values, error and completion. */
function record<T>(source: Observable<T>) {
  const outcome = {
    values: [] as T[],
    error: null as unknown,
    complete: false,
  };
  source.subscribe({
    next: (value) => outcome.values.push(value),
    error: (error) => (outcome.error = error),
    complete: () => (outcome.complete = true),
  });
  return outcome;
}

const PIPELINE_BODY = { options: { bucket: "outputs" } };

describe("LaunchStarter", () => {
  it("builds a request for all Start Nodes and one for a single Node", () => {
    const pipeline = toPlain(pipelineRequest());
    const node = toPlain(nodeRequest("node_two"));

    expect(pipeline).toEqual(PIPELINE_BODY);
    expect(node).toEqual({
      options: { bucket: "outputs" },
      inclusive: { nodes: ["node_two"] },
    });
  });

  it("saves a dirty project at once, then launches once it is saved", () => {
    const saves = fakeSaves("dirty");
    const launches = fakeLaunches();
    const started = launch();

    const outcome = record(
      new LaunchStarter(launches, saves).pipeline(PROJECT_A_ID),
    );
    const kicked = saves.kicks;
    const whileDirty = launches.posted.length;
    saves.statusChanges.next("saving");
    const whileSaving = launches.posted.length;
    saves.statusChanges.next("saved");
    launches.answers[0].next(started);
    launches.answers[0].complete();

    expect(kicked).toBe(1);
    expect(whileDirty).toBe(0);
    expect(whileSaving).toBe(0);
    expect(launches.posted).toEqual([
      { project: PROJECT_A_ID, request: PIPELINE_BODY },
    ]);
    expect(outcome.values).toEqual([started]);
    expect(outcome.complete).toBe(true);
  });

  it("ends the launch with an error when the save fails, posting nothing", () => {
    const saves = fakeSaves("dirty");
    const launches = fakeLaunches();

    const outcome = record(
      new LaunchStarter(launches, saves).node(PROJECT_A_ID, "node_two"),
    );
    saves.statusChanges.next("saving");
    saves.statusChanges.next("error");

    expect(outcome.error).toBeInstanceOf(ProjectNotSavedError);
    expect(outcome.values).toEqual([]);
    expect(launches.posted).toEqual([]);
    expect(saves.statusChanges.observed).toBe(false);
  });

  it("waits for the new save after an earlier one failed", () => {
    const saves = fakeSaves("error");
    saves.kick = () => {
      saves.kicks++;
      // As ProjectManager does: kicking starts a new save at once.
      saves.statusChanges.next("saving");
    };
    const launches = fakeLaunches();

    const outcome = record(
      new LaunchStarter(launches, saves).node(PROJECT_A_ID, "node_two"),
    );
    const whileSaving = launches.posted.length;
    saves.statusChanges.next("saved");

    expect(whileSaving).toBe(0);
    expect(outcome.error).toBeNull();
    expect(launches.posted[0].request).toEqual({
      options: { bucket: "outputs" },
      inclusive: { nodes: ["node_two"] },
    });
  });

  it("launches at once a project with nothing to save", () => {
    const saves = fakeSaves(null);
    const launches = fakeLaunches();

    record(new LaunchStarter(launches, saves).pipeline(PROJECT_A_ID));

    expect(saves.kicks).toBe(1);
    expect(launches.posted.length).toBe(1);
  });

  it("saves and posts nothing until subscribed", () => {
    const saves = fakeSaves("saved");
    const launches = fakeLaunches();

    new LaunchStarter(launches, saves).pipeline(PROJECT_A_ID);

    expect(saves.kicks).toBe(0);
    expect(launches.posted).toEqual([]);
  });

  it("launches a given request as it is without a save", () => {
    const launches = fakeLaunches();
    const request = toInstance(
      { options: { bucket: "artefacts" }, inputs: { topic: "Cats" } },
      LaunchRequest,
    );

    record(new LaunchStarter(launches).start(PROJECT_A_ID, request));

    expect(launches.posted).toEqual([
      {
        project: PROJECT_A_ID,
        request: {
          options: { bucket: "artefacts" },
          inputs: { topic: "Cats" },
        },
      },
    ]);
  });

  it("passes a launch failure on", () => {
    const launches = fakeLaunches();
    const failure = new Error("Launch request is invalid");

    const outcome = record(
      new LaunchStarter(launches, fakeSaves("saved")).pipeline(PROJECT_A_ID),
    );
    launches.answers[0].error(failure);

    expect(outcome.error).toBe(failure);
  });
});

/** A launch_runs row as the model reads it. */
function launchRun(durationMs: number): LaunchRun {
  return toInstance(
    {
      launch: LAUNCH_ID,
      status: "done",
      finishedAt: "2026-11-27T10:01:46.500Z",
      durationMs,
    },
    LaunchRun,
  );
}

/** Recorded runs the test answers; counts the reads per launch. */
function fakeRuns() {
  const runs = {
    reads: [] as string[],
    answers: [] as Subject<LaunchRun | null>[],
    run: (id: string) => {
      runs.reads.push(id);
      const answer = new Subject<LaunchRun | null>();
      runs.answers.push(answer);
      return answer;
    },
  };
  return runs satisfies LaunchRuns;
}

/** A launch that started `seconds` ago. */
function startedLaunch(seconds: number, id = LAUNCH_ID): Launch {
  const started = launch();
  started._id = id;
  started.startedAt = new Date(Date.now() - seconds * 1000);
  return started;
}

describe("RunClock", () => {
  it("ticks while running, then freezes when done", async () => {
    vi.useFakeTimers();
    const runs = fakeRuns();
    const clock = new RunClock(runs);
    clock.follow(startedLaunch(42));

    clock.sync("running");
    const running = clock.elapsed();
    await vi.advanceTimersByTimeAsync(1000);
    const ticked = clock.elapsed();
    clock.sync("running");
    await vi.advanceTimersByTimeAsync(1000);
    clock.sync("done");
    const done = clock.elapsed();
    await vi.advanceTimersByTimeAsync(5000);
    clock.sync("done");
    runs.answers[0].next(launchRun(104_500));

    expect(running).toBe("0:42");
    expect(ticked).toBe("0:43");
    expect(done).toBe("0:44");
    expect(clock.elapsed()).toBe("0:44");
    expect(clock.recordedRun()?.durationMs).toBe(104_500);
    expect(runs.reads).toEqual([LAUNCH_ID]);
  });

  describe("the recorded run of a launch that ends while shown (#1182)", () => {
    function endedLive() {
      vi.useFakeTimers();
      const runs = fakeRuns();
      const clock = new RunClock(runs);
      clock.follow(startedLaunch(42));
      clock.sync("running");
      clock.sync("done");
      return { runs, clock };
    }

    it("is read by the change that stops the clock", () => {
      const { runs, clock } = endedLive();

      runs.answers[0].next(launchRun(42_000));

      expect(clock.recordedRun()?.durationMs).toBe(42_000);
      expect(runs.reads).toEqual([LAUNCH_ID]);
    });

    it.each([
      { kind: "is not recorded yet", fail: false },
      { kind: "can't be read", fail: true },
    ])("is read again while it $kind", async ({ fail }) => {
      const { runs, clock } = endedLive();

      if (fail) {
        runs.answers[0].error(new Error("offline"));
      } else {
        runs.answers[0].next(null);
      }
      await vi.advanceTimersByTimeAsync(RUN_RETRY_DELAYS[0]);
      runs.answers[1].next(launchRun(42_000));
      await vi.advanceTimersByTimeAsync(120_000);

      expect(clock.recordedRun()?.durationMs).toBe(42_000);
      expect(runs.reads).toHaveLength(2);
    });

    it("is given up when it never comes, as for a Test Run", async () => {
      const { runs, clock } = endedLive();

      for (const delay of RUN_RETRY_DELAYS) {
        runs.answers.at(-1).next(null);
        await vi.advanceTimersByTimeAsync(delay);
      }
      runs.answers.at(-1).next(null);
      await vi.advanceTimersByTimeAsync(600_000);

      expect(runs.reads).toHaveLength(RUN_RETRY_DELAYS.length + 1);
      expect(clock.recordedRun()).toBeNull();
    });

    it("is not read again once the page lets go of it", async () => {
      const { runs, clock } = endedLive();
      runs.answers[0].next(null);

      clock.stop();
      await vi.advanceTimersByTimeAsync(120_000);

      expect(runs.reads).toHaveLength(1);
    });

    it("is read anew when the launch turned out to run on", async () => {
      const { runs, clock } = endedLive();
      runs.answers[0].next(null);

      clock.sync("running");
      await vi.advanceTimersByTimeAsync(120_000);
      const whileRunning = runs.reads.length;
      clock.sync("done");
      runs.answers[1].next(launchRun(162_000));

      expect(whileRunning).toBe(1);
      expect(clock.recordedRun()?.durationMs).toBe(162_000);
    });
  });

  it("shows the recorded total of a launch that is done when it opens", () => {
    const runs = fakeRuns();
    const clock = new RunClock(runs);
    clock.follow(startedLaunch(1));

    clock.sync("done");
    const before = clock.elapsed();
    runs.answers[0].next(launchRun(3_725_000));
    clock.sync("failed");

    expect(before).toBeNull();
    expect(clock.elapsed()).toBe("1:02:05");
    expect(runs.reads).toEqual([LAUNCH_ID]);
  });

  it("shows no total while the run is not recorded", () => {
    const runs = fakeRuns();
    const clock = new RunClock(runs);
    clock.follow(startedLaunch(1));

    clock.sync("done");
    runs.answers[0].next(null);

    expect(clock.elapsed()).toBeNull();
    expect(clock.recordedRun()).toBeNull();
  });

  it("reads no run for an idle launch or no launch", () => {
    const runs = fakeRuns();
    const clock = new RunClock(runs);

    clock.sync("done");
    clock.follow(startedLaunch(1));
    clock.sync("idle");
    clock.sync(null);

    expect(runs.reads).toEqual([]);
    expect(clock.elapsed()).toBeNull();
  });

  it("starts blank for another launch and drops the old one's run", async () => {
    vi.useFakeTimers();
    const runs = fakeRuns();
    const clock = new RunClock(runs);
    clock.follow(startedLaunch(10));
    clock.sync("done");
    const stale = runs.answers[0];

    clock.follow(startedLaunch(20, "launch_other"));
    stale.next(launchRun(5_000));
    const blank = clock.elapsed();
    clock.sync("running");

    expect(blank).toBeNull();
    expect(clock.recordedRun()).toBeNull();
    expect(clock.elapsed()).toBe("0:20");
    clock.stop();
  });

  it("keeps its clock when the same launch is shown again", async () => {
    vi.useFakeTimers();
    const clock = new RunClock(fakeRuns());
    const shown = startedLaunch(5);
    clock.follow(shown);
    clock.sync("running");

    clock.follow(shown);
    await vi.advanceTimersByTimeAsync(1000);

    expect(clock.elapsed()).toBe("0:06");
    clock.stop();
  });
});
