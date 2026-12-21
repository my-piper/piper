import { DOCUMENT, inject, Injectable } from "@angular/core";
import { filter, fromEvent, map, merge, Observable } from "rxjs";
import { LAUNCH_ROOM } from "src/consts/rooms";
import { LaunchStartedEvent, PipelineEvent } from "src/models/events";
import { LiveService } from "src/services/live.service";
import { toInstance } from "src/utils/models";

/**
 * The socket events a launch room carries about its nodes, as `{ launch,
 * node }` (backend `notify()` calls in jobs/), by the name the feed uses.
 */
const NODE_EVENTS = {
  node_running: "running",
  node_done: "done",
  node_progress: "progress",
  node_not_ready: "not_ready",
  // the sandbox could not run the node: its job waits and runs it again
  // (backend packages/nodes/sandbox-wait). The node stays running meanwhile,
  // as its status says, so the launch can still be stopped.
  node_sandbox_unavailable: "sandbox_unavailable",
  node_error: "error",
  node_flow: "flow",
  node_reset: "reset",
  node_gonna_repeat: "repeat",
  // an interrupt stopped the running node (backend launching.interrupt)
  node_stopped: "stopped",
} as const;

/**
 * The user room's events that a launch ended (backend apply-outcome.ts and
 * run-metrics.ts), as `{ launch }`.
 */
const LAUNCH_END_EVENTS = ["pipeline_done", "launch_ended"] as const;

export type NodeEventType = (typeof NODE_EVENTS)[keyof typeof NODE_EVENTS];

/** Something happened to one node of a launch. */
export interface NodeEvent {
  type: NodeEventType;
  node: string;
}

/** Node events of one launch from the socket, in the launch's room. */
@Injectable({ providedIn: "root" })
export class SocketLaunchEvents implements LaunchEvents {
  private readonly live = inject(LiveService);
  private readonly document = inject(DOCUMENT);

  of(launch: string): Observable<NodeEvent> {
    return new Observable<NodeEvent>((subscriber) => {
      const leave = this.live.subscribe(LAUNCH_ROOM(launch));
      const events = Object.entries(NODE_EVENTS).map(([name, type]) =>
        this.live.onEvent<object>(name).pipe(
          map((data) => toInstance(data, PipelineEvent)),
          filter((event) => event.launch === launch),
          map(({ node }) => ({ type, node })),
        ),
      );
      const subscription = merge(...events).subscribe(subscriber);
      return () => {
        subscription.unsubscribe();
        leave();
      };
    });
  }

  started(launch: string): Observable<Date> {
    return new Observable<Date>((subscriber) => {
      const leave = this.live.subscribe(LAUNCH_ROOM(launch));
      const subscription = this.live
        .onEvent<object>("launch_started")
        .pipe(
          map((data) => toInstance(data, LaunchStartedEvent)),
          filter((event) => event.launch === launch),
          map(({ startedAt }) => startedAt),
        )
        .subscribe(subscriber);
      return () => {
        subscription.unsubscribe();
        leave();
      };
    });
  }

  resyncs(launch: string): Observable<void> {
    const ended = LAUNCH_END_EVENTS.map((name) =>
      this.live.onEvent<object>(name).pipe(
        map((data) => toInstance(data, PipelineEvent)),
        filter((event) => event.launch === launch),
      ),
    );
    const visible = fromEvent(this.document, "visibilitychange").pipe(
      filter(() => this.document.visibilityState === "visible"),
    );
    return merge(this.live.joined(LAUNCH_ROOM(launch)), visible, ...ended).pipe(
      map((): void => undefined),
    );
  }
}

/**
 * Where the Launch feed hears about node events: the socket in the app, a
 * fake in component tests (`tests/helpers/launch-events.ts`).
 */
@Injectable({ providedIn: "root", useExisting: SocketLaunchEvents })
export abstract class LaunchEvents {
  /** The node events of a launch while subscribed. */
  abstract of(launch: string): Observable<NodeEvent>;

  /**
   * When a Launch that waited in its scope started (`launch_started` in its
   * room), while subscribed. Missed like any socket event: see `resyncs`.
   */
  abstract started(launch: string): Observable<Date>;

  /**
   * When events of the launch may have been missed and its nodes should be
   * loaded again: its room was (re)joined, the page became visible again, or
   * the launch ended. Socket events are delivered at most once.
   */
  abstract resyncs(launch: string): Observable<void>;
}
