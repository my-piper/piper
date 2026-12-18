import { Subject, throwError } from "rxjs";
import { LaunchStatus } from "src/models/launch";
import { NodeEvent } from "src/services/launch-events";
import {
  LaunchOutcome,
  LaunchStatuses,
  OUTCOME_POLL_INTERVAL,
} from "src/utils/launch-outcome";
import { toInstance } from "src/utils/models";
import { FakeLaunchEvents } from "../../helpers/launch-events";

/**
 * GET /api/launches/status for one launch: each read waits on its own
 * subject, so a test answers the reads it means to, in any order.
 */
function fakeStatuses() {
  const statuses = {
    reads: [] as string[],
    answers: [] as Subject<LaunchStatus | null>[],
    failing: false,
    status(launch: string) {
      statuses.reads.push(launch);
      if (statuses.failing) {
        return throwError(() => new Error("offline"));
      }
      const answer = new Subject<LaunchStatus | null>();
      statuses.answers.push(answer);
      return answer;
    },
  };
  return statuses satisfies LaunchStatuses;
}

function status(value: string, interruptCause?: string): LaunchStatus {
  return toInstance(
    { _id: "launch_1", status: value, activeUntil: null, interruptCause },
    LaunchStatus,
  );
}

/** The fake events with no node events: only resyncs matter here. */
function fakeEvents() {
  const events = new FakeLaunchEvents();
  return Object.assign(events, { of: () => new Subject<NodeEvent>() });
}

describe("LaunchOutcome", () => {
  it("reads the status of a launch it follows and keeps how it ended", () => {
    const statuses = fakeStatuses();
    const outcome = new LaunchOutcome(statuses, fakeEvents());
    const changes: LaunchStatus[] = [];
    outcome.changes.subscribe((s) => changes.push(s));

    outcome.follow("launch_1");
    statuses.answers[0].next(status("interrupted", "caller_ended"));

    expect(statuses.reads).toEqual(["launch_1"]);
    expect(outcome.ended()?.status).toBe("interrupted");
    expect(outcome.ended()?.interruptCause).toBe("caller_ended");
    expect(changes.map((s) => s.status)).toEqual(["interrupted"]);
  });

  it("keeps nothing while the launch runs or is stalled", () => {
    const statuses = fakeStatuses();
    const outcome = new LaunchOutcome(statuses, fakeEvents());

    outcome.follow("launch_1");
    statuses.answers[0].next(status("running"));
    const running = outcome.ended();
    statuses.answers[0].next(status("stalled"));

    expect(running).toBeNull();
    expect(outcome.ended()).toBeNull();
  });

  it("reads again on each resync until the launch ended, then stops", () => {
    const statuses = fakeStatuses();
    const events = fakeEvents();
    const outcome = new LaunchOutcome(statuses, events);
    outcome.follow("launch_1");
    statuses.answers[0].next(status("running"));

    events.resync("launch_1");
    statuses.answers[1].next(status("done"));
    events.resync("launch_1");

    expect(statuses.reads).toHaveLength(2);
    expect(outcome.ended()?.status).toBe("done");
  });

  it("keeps the first ended status when reads overlap", () => {
    const statuses = fakeStatuses();
    const events = fakeEvents();
    const outcome = new LaunchOutcome(statuses, events);
    outcome.follow("launch_1");
    events.resync("launch_1");

    statuses.answers[1].next(status("interrupted"));
    statuses.answers[0].next(status("running"));

    expect(statuses.reads).toHaveLength(2);
    expect(outcome.ended()?.status).toBe("interrupted");
  });

  it("polls only while the canvas sees nothing running", async () => {
    vi.useFakeTimers();
    const statuses = fakeStatuses();
    const outcome = new LaunchOutcome(statuses, fakeEvents());
    outcome.follow("launch_1");
    statuses.answers[0].next(status("running"));

    outcome.sync("running");
    await vi.advanceTimersByTimeAsync(OUTCOME_POLL_INTERVAL);
    const whileRunning = statuses.reads.length;
    outcome.sync("done");
    outcome.sync("done");
    await vi.advanceTimersByTimeAsync(OUTCOME_POLL_INTERVAL);
    statuses.answers[1].next(status("error"));
    await vi.advanceTimersByTimeAsync(OUTCOME_POLL_INTERVAL);

    expect(whileRunning).toBe(1);
    expect(statuses.reads).toHaveLength(2);
    expect(outcome.ended()?.status).toBe("error");
  });

  it("asks again after a failed read", async () => {
    vi.useFakeTimers();
    const statuses = fakeStatuses();
    statuses.failing = true;
    const outcome = new LaunchOutcome(statuses, fakeEvents());
    outcome.follow("launch_1");
    outcome.sync("idle");
    await vi.advanceTimersByTimeAsync(OUTCOME_POLL_INTERVAL);

    statuses.failing = false;
    await vi.advanceTimersByTimeAsync(OUTCOME_POLL_INTERVAL);
    statuses.answers[0].next(status("done"));

    expect(statuses.reads).toHaveLength(3);
    expect(outcome.ended()?.status).toBe("done");
    outcome.stop();
  });

  it("starts blank for another launch and keeps the same one", () => {
    const statuses = fakeStatuses();
    const outcome = new LaunchOutcome(statuses, fakeEvents());
    outcome.follow("launch_1");
    statuses.answers[0].next(status("done"));

    outcome.follow("launch_1");
    const same = outcome.ended()?.status;
    outcome.follow("launch_2");

    expect(same).toBe("done");
    expect(outcome.ended()).toBeNull();
    expect(statuses.reads).toEqual(["launch_1", "launch_2"]);
    outcome.stop();
  });
});
