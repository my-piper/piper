import { signal } from "@angular/core";
import { Subject } from "rxjs";
import { Launch, LaunchStatus } from "src/models/launch";
import { LaunchRun } from "src/models/launch-run";
import { NodeEvent } from "src/services/launch-events";
import { LaunchFeed } from "src/services/launch-feeds";
import { FollowedLaunch } from "src/utils/followed-launch";
import { interruptCauseText } from "src/utils/interrupt-cause";
import { OUTCOME_POLL_INTERVAL } from "src/utils/launch-outcome";
import { LaunchState, NodeRunState } from "src/utils/launch-state";
import { toInstance } from "src/utils/models";
import { projectA } from "../../fixtures/models";
import { FakeLaunchEvents } from "../../helpers/launch-events";

type States = Readonly<Record<string, NodeRunState>>;

/** One feed per launch, whose launch state and node states the test sets. */
function fakeFeeds() {
  const make = (launch: string) => {
    const state = signal<LaunchState | null>(null);
    const states = signal<States>({});
    const changes = new Subject<States>();
    const fake = {
      released: 0,
      watched: [] as string[],
      unwatched: 0,
      feed: {
        launch,
        states,
        changes,
        launchState: (): LaunchState | null => state(),
        events: () => new Subject<NodeEvent>(),
        release: () => void fake.released++,
      } satisfies LaunchFeed,
      becomes(next: LaunchState, nodes: States = {}) {
        state.set(next);
        states.set(nodes);
        changes.next(nodes);
      },
    };
    return fake;
  };
  const made = new Map<string, ReturnType<typeof make>>();
  const of = (launch: string) => {
    const fake = made.get(launch) ?? make(launch);
    made.set(launch, fake);
    return fake;
  };
  return {
    of,
    open: (launch: string) => of(launch).feed,
    watch: (launch: string, node: string) => {
      of(launch).watched.push(node);
      return { release: (): void => void of(launch).unwatched++ } as never;
    },
  };
}

function launchOf(id: string, startedAt?: Date): Launch {
  const { pipeline } = projectA();
  return Object.assign(new Launch(), { _id: id, pipeline, startedAt });
}

function setup() {
  const feeds = fakeFeeds();
  const events = Object.assign(new FakeLaunchEvents(), {
    of: () => new Subject<NodeEvent>(),
  });
  const statusReads: Subject<LaunchStatus | null>[] = [];
  const runReads: Subject<LaunchRun | null>[] = [];
  const launchReads: Subject<Launch>[] = [];
  const answer = <T>(reads: Subject<T>[]) => {
    const read = new Subject<T>();
    reads.push(read);
    return read;
  };
  const nodes = [...projectA().pipeline.nodes.keys()];
  const followed = new FollowedLaunch(
    {
      feeds,
      events,
      statuses: { status: () => answer(statusReads) },
      runs: { run: () => answer(runReads) },
      reads: { read: () => answer(launchReads) },
    },
    () => ({ nodes, flows: [], start: [] }),
  );
  return { feeds, events, statusReads, runReads, launchReads, nodes, followed };
}

function ended(status: string): LaunchStatus {
  return toInstance(
    {
      _id: "launch_1",
      status,
      activeUntil: null,
      interruptCause: "caller_ended",
    },
    LaunchStatus,
  );
}

const NOW = new Date("2026-05-01T10:00:00Z");

describe("FollowedLaunch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("watches every node and counts the time while the launch runs", () => {
    const { feeds, nodes, followed } = setup();
    followed.follow(launchOf("launch_1", NOW));

    feeds.of("launch_1").becomes("running", { [nodes[0]]: "done" });
    vi.advanceTimersByTime(3_000);

    expect(feeds.of("launch_1").watched).toEqual(nodes);
    expect(followed.state()).toBe("running");
    expect(followed.progress().done).toBe(1);
    expect(followed.elapsed()).toBe("0:03");
    followed.stop();
  });

  it("ends as its status says once no node runs, and stops the clock", () => {
    const { feeds, statusReads, followed } = setup();
    followed.follow(launchOf("launch_1", NOW));
    feeds.of("launch_1").becomes("running");
    vi.advanceTimersByTime(3_000);

    statusReads[0].next(ended("interrupted"));
    const whileNodesRun = followed.state();
    feeds.of("launch_1").becomes("idle");
    vi.advanceTimersByTime(5_000);

    expect(whileNodesRun).toBe("running");
    expect(followed.state()).toBe("stopped");
    expect(followed.interruptCause()).toBe(interruptCauseText("caller_ended"));
    expect(followed.elapsed()).toBe("0:03");
    followed.stop();
  });

  it("reads the recorded run of a launch that had already ended", () => {
    const { statusReads, runReads, followed } = setup();
    followed.follow(launchOf("launch_1", NOW));

    statusReads[0].next(ended("done"));
    runReads[0].next(
      toInstance({ status: "done", durationMs: 65_000 }, LaunchRun),
    );

    expect(followed.state()).toBe("done");
    expect(followed.recordedRun()?.status).toBe("done");
    expect(followed.elapsed()).toBe("1:05");
    followed.stop();
  });

  it("polls the status of a launch whose nodes report nothing", () => {
    const { statusReads, followed } = setup();
    followed.follow(launchOf("launch_1", NOW));

    vi.advanceTimersByTime(OUTCOME_POLL_INTERVAL);

    expect(statusReads).toHaveLength(2);
    followed.stop();
  });

  it("keeps the feed when the same launch is followed again", () => {
    const { feeds, nodes, followed } = setup();
    followed.follow(launchOf("launch_1", NOW));

    followed.follow(launchOf("launch_1", NOW));

    expect(feeds.of("launch_1").released).toBe(0);
    expect(feeds.of("launch_1").watched).toEqual(nodes);
    followed.stop();
  });

  it("lets go of one launch when it follows another", () => {
    const { feeds, nodes, followed } = setup();
    followed.follow(launchOf("launch_1", NOW));
    followed.markInterrupted();

    followed.follow(launchOf("launch_2", NOW));

    expect(feeds.of("launch_1").released).toBe(1);
    expect(feeds.of("launch_1").unwatched).toBe(nodes.length);
    expect(followed.launch()?._id).toBe("launch_2");
    expect(followed.interrupted()).toBe(false);
    followed.stop();
  });

  it("learns when a waiting launch started", () => {
    const { events, launchReads, followed } = setup();
    followed.follow(launchOf("launch_1"));

    events.resync("launch_1");
    launchReads[0].next(launchOf("launch_1", NOW));

    expect(followed.launch()?.startedAt).toEqual(NOW);
    followed.stop();
  });

  it("stops everything when nothing is followed", () => {
    const { feeds, statusReads, followed } = setup();
    followed.follow(launchOf("launch_1", NOW));

    followed.follow(null);
    vi.advanceTimersByTime(OUTCOME_POLL_INTERVAL * 2);

    expect(feeds.of("launch_1").released).toBe(1);
    expect(followed.launch()).toBeNull();
    expect(followed.state()).toBeNull();
    expect(statusReads).toHaveLength(1);
  });
});
