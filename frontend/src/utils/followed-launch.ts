import { computed, signal } from "@angular/core";
import { Subscription } from "rxjs";
import { Launch } from "src/models/launch";
import { LaunchEvents } from "src/services/launch-events";
import { LaunchFeed, LaunchFeeds, NodeFeed } from "src/services/launch-feeds";
import {
  interruptCauseText,
  runInterruptCause,
} from "src/utils/interrupt-cause";
import { LaunchOutcome, LaunchStatuses } from "src/utils/launch-outcome";
import { LaunchReads, launchStart } from "src/utils/launch-start";
import { LaunchRuns, RunClock } from "src/utils/launch-starter";
import {
  endedState,
  LaunchGraph,
  LaunchState,
  NodeProgress,
  nodeProgress,
} from "src/utils/launch-state";

type Sources = {
  feeds: Pick<LaunchFeeds, "open" | "watch">;
  events: LaunchEvents;
  statuses: LaunchStatuses;
  runs: LaunchRuns;
  reads: LaunchReads;
};

/**
 * The Launch a canvas shows, from its start to how it ended. It brings
 * together what each source knows: the Launch feed (its Nodes' events), the
 * status (`LaunchOutcome`), the recorded run (`RunClock`) and the start of a
 * Launch that waits in its scope (`launchStart`), and keeps them in step: the
 * clock and the status poll follow `state`, and an ended status stops both.
 */
export class FollowedLaunch {
  private readonly current = signal<Launch | null>(null);
  /** The Launch followed; its `startedAt` is set once it starts. */
  readonly launch = this.current.asReadonly();

  private readonly stopped = signal(false);
  /** Stop succeeded for this Launch (`markInterrupted`). */
  readonly interrupted = this.stopped.asReadonly();

  /** The feed of the Launch and of all its Nodes, shown as cards or not. */
  private readonly feed = signal<LaunchFeed | null>(null);
  private nodes: NodeFeed[] = [];
  private changes: Subscription | null = null;
  private start: Subscription | null = null;

  private readonly clock: RunClock;
  private readonly outcome: LaunchOutcome;

  /**
   * The Launch's state: from its Nodes, and from its status or its recorded
   * run once it ended.
   */
  readonly state = computed<LaunchState | null>(() =>
    endedState(
      this.feed()?.launchState(this.graph()) ?? null,
      this.outcome.ended()?.status ?? this.clock.recordedRun()?.status,
    ),
  );

  /** Done, failed and running Nodes. */
  readonly progress = computed<NodeProgress>(() =>
    nodeProgress(this.graph().nodes, this.feed()?.states() ?? {}),
  );

  /** Why it was interrupted, from its status, else from its recorded run. */
  readonly interruptCause = computed(() => {
    const ended = this.outcome.ended();
    const recorded = runInterruptCause(this.clock.recordedRun());
    return ended?.status === "interrupted"
      ? (interruptCauseText(ended.interruptCause) ?? recorded)
      : recorded;
  });

  /** Time since it started; the recorded total when it had already ended. */
  get elapsed() {
    return this.clock.elapsed;
  }

  /** Its recorded run, once it ended. */
  get recordedRun() {
    return this.clock.recordedRun;
  }

  /** `graph` is the Launch's Pipeline as the canvas shows it. */
  constructor(
    private readonly sources: Sources,
    private readonly graph: () => LaunchGraph,
  ) {
    this.clock = new RunClock(sources.runs);
    this.outcome = new LaunchOutcome(sources.statuses, sources.events);
    // An ended status can change the state with no node event: the clock
    // reads the recorded run then. Silent once `stop` ended its reads.
    this.outcome.changes.subscribe(() => this.clock.sync(this.state()));
  }

  /** Follows `launch`, or nothing for null; the same one goes on as it is. */
  follow(launch: Launch | null) {
    this.current.set(launch);
    this.stopped.set(false);
    this.clock.follow(launch);
    this.outcome.follow(launch?._id ?? null);
    if (!launch || launch._id !== this.feed()?.launch) {
      this.closeFeed();
      if (launch) {
        this.openFeed(launch);
      }
    }
    // a Launch none of whose Nodes report anything is polled too
    this.outcome.sync(this.state());
  }

  /** The user stopped it: known before any event tells so. */
  markInterrupted() {
    this.stopped.set(true);
  }

  /** Lets go of everything it listens to, reads and polls. */
  stop() {
    this.closeFeed();
    this.clock.stop();
    this.outcome.stop();
  }

  private openFeed(launch: Launch) {
    const { feeds, events, reads } = this.sources;
    // before the feed joins the room, so the join reads the start again
    if (!launch.startedAt) {
      this.start = launchStart(launch, events, reads).subscribe((startedAt) =>
        this.started(launch._id, startedAt),
      );
    }
    const feed = feeds.open(launch._id);
    this.feed.set(feed);
    this.changes = feed.changes.subscribe(() => {
      this.clock.sync(this.state());
      this.outcome.sync(this.state());
    });
    this.nodes = [...launch.pipeline.nodes.keys()].map((node) =>
      feeds.watch(launch._id, node),
    );
  }

  /** It left its scope's queue: the clock counts from now on (#1036). */
  private started(id: string, startedAt: Date) {
    const shown = this.current();
    if (shown?._id !== id) {
      return;
    }
    const launch = Object.assign(new Launch(), shown, { startedAt });
    this.current.set(launch);
    this.clock.follow(launch);
  }

  private closeFeed() {
    this.changes?.unsubscribe();
    this.changes = null;
    this.start?.unsubscribe();
    this.start = null;
    this.nodes.forEach((node) => node.release());
    this.nodes = [];
    this.feed()?.release();
    this.feed.set(null);
  }
}
