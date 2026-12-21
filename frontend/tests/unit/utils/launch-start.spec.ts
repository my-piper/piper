import { Observable, of, Subject, throwError } from "rxjs";
import { Launch } from "src/models/launch";
import { launchStart, LaunchReads } from "src/utils/launch-start";
import { toInstance } from "src/utils/models";
import { LAUNCH_ID } from "../../fixtures/plain";
import { FakeLaunchEvents } from "../../helpers/launch-events";

const LAUNCHED_AT = "2026-03-01T12:00:00.000Z";
const STARTED_AT = new Date("2026-03-01T12:00:05.000Z");

function queuedLaunch(): Launch {
  return toInstance({ _id: LAUNCH_ID, launchedAt: LAUNCHED_AT }, Launch);
}

/** Answers each read with the next of `answers`, and counts the reads. */
function readsOf(...answers: Observable<Launch>[]) {
  const reads = {
    count: 0,
    read: (launch: string) => {
      reads.count++;
      expect(launch).toBe(LAUNCH_ID);
      return answers.shift() ?? of(queuedLaunch());
    },
  };
  return reads satisfies LaunchReads;
}

function startedLaunch(): Launch {
  return Object.assign(queuedLaunch(), { startedAt: STARTED_AT });
}

describe("launchStart", () => {
  it("gives the start of a launch that already started without listening", () => {
    const events = new FakeLaunchEvents();
    const reads = readsOf();
    const starts: Date[] = [];

    launchStart(startedLaunch(), events, reads).subscribe((at) =>
      starts.push(at),
    );

    expect(starts).toEqual([STARTED_AT]);
    expect(reads.count).toBe(0);
  });

  it("gives the start the launch room tells, once", () => {
    const events = new FakeLaunchEvents();
    const reads = readsOf();
    const starts: Date[] = [];
    launchStart(queuedLaunch(), events, reads).subscribe((at) =>
      starts.push(at),
    );

    events.start("launch_other", new Date());
    events.start(LAUNCH_ID, STARTED_AT);
    events.start(LAUNCH_ID, new Date());

    expect(starts).toEqual([STARTED_AT]);
    expect(reads.count).toBe(0);
  });

  it("reads the launch again on each resync until it started", () => {
    const events = new FakeLaunchEvents();
    const reads = readsOf(
      of(queuedLaunch()),
      throwError(() => new Error("offline")),
      of(startedLaunch()),
    );
    const starts: Date[] = [];
    launchStart(queuedLaunch(), events, reads).subscribe((at) =>
      starts.push(at),
    );

    events.resync(LAUNCH_ID);
    events.resync(LAUNCH_ID);
    const before = [...starts];
    events.resync(LAUNCH_ID);
    events.resync(LAUNCH_ID);

    expect(before).toEqual([]);
    expect(starts).toEqual([STARTED_AT]);
    expect(reads.count).toBe(3);
  });

  it("reads once at a time however many resyncs come", () => {
    const events = new FakeLaunchEvents();
    const answer = new Subject<Launch>();
    const reads = readsOf(answer);
    const starts: Date[] = [];
    launchStart(queuedLaunch(), events, reads).subscribe((at) =>
      starts.push(at),
    );

    events.resync(LAUNCH_ID);
    events.resync(LAUNCH_ID);
    answer.next(startedLaunch());

    expect(reads.count).toBe(1);
    expect(starts).toEqual([STARTED_AT]);
  });
});
