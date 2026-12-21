import { HttpTestingController } from "@angular/common/http/testing";
import { Provider } from "@angular/core";
import { filter, map, Observable, Subject } from "rxjs";
import {
  LaunchEvents,
  NodeEvent,
  NodeEventType,
} from "src/services/launch-events";
import { LaunchFeeds } from "src/services/launch-feeds";

/**
 * The Launch feed's event source for component specs, in place of the socket:
 * `emit` delivers a node event of a launch to the feeds listening to it,
 * `start` tells a launch started, `resync` tells them to load their nodes
 * again.
 * The socket adapter itself is covered by `unit/services/launch-events.spec.ts`
 * and the editor specs.
 */
export class FakeLaunchEvents implements LaunchEvents {
  private readonly subjects = new Map<string, Subject<NodeEvent>>();
  private readonly counts = new Map<string, number>();
  private readonly resyncs$ = new Subject<string>();
  private readonly starts$ = new Subject<{ launch: string; at: Date }>();

  of(launch: string): Observable<NodeEvent> {
    return new Observable<NodeEvent>((subscriber) => {
      this.counts.set(launch, this.listeners(launch) + 1);
      const subscription = this.subject(launch).subscribe(subscriber);
      return () => {
        subscription.unsubscribe();
        this.counts.set(launch, this.listeners(launch) - 1);
      };
    });
  }

  started(launch: string): Observable<Date> {
    return this.starts$.pipe(
      filter((start) => start.launch === launch),
      map(({ at }) => at),
    );
  }

  /** Tells the launch's listeners it started at `at`. */
  start(launch: string, at: Date) {
    this.starts$.next({ launch, at });
  }

  resyncs(launch: string): Observable<void> {
    return this.resyncs$.pipe(
      filter((l) => l === launch),
      map((): void => undefined),
    );
  }

  resync(launch: string) {
    this.resyncs$.next(launch);
  }

  emit(launch: string, type: NodeEventType, node: string) {
    this.subject(launch).next({ type, node });
  }

  /** How many feeds listen to a launch (each joins its room once). */
  listeners(launch: string): number {
    return this.counts.get(launch) ?? 0;
  }

  /** How many feeds listen to any launch. */
  total(): number {
    return [...this.counts.values()].reduce((a, b) => a + b, 0);
  }

  private subject(launch: string) {
    let subject = this.subjects.get(launch);
    if (!subject) {
      subject = new Subject<NodeEvent>();
      this.subjects.set(launch, subject);
    }
    return subject;
  }
}

/**
 * The Launch feeds a launch view provides, on a fake event source: for specs
 * that render a node drawer or the logs without the canvas editor.
 */
export function provideFakeLaunchFeeds(
  events = new FakeLaunchEvents(),
): Provider[] {
  return [
    LaunchFeeds,
    { provide: FakeLaunchEvents, useValue: events },
    { provide: LaunchEvents, useValue: events },
  ];
}

/**
 * Answers the canvas's reads of a launch's Child Launches
 * (`GET /api/launches?parent=…`, `ChildLaunches`): each started by one of
 * `nodes`, and an empty next page. Returns how many reads it answered.
 */
export function answerChildLaunches(
  controller: HttpTestingController,
  nodes: string[] = [],
): number {
  const isRead = (r: {
    method: string;
    url: string;
    params: { has(name: string): boolean };
  }) =>
    r.method === "GET" && r.url === "/api/launches" && r.params.has("parent");
  let answered = 0;
  // a page answered asks for the next one
  for (
    let reads = controller.match(isRead);
    reads.length > 0;
    reads = controller.match(isRead)
  ) {
    // a launch the canvas stopped showing has cancelled its read
    for (const read of reads.filter(({ cancelled }) => !cancelled)) {
      read.flush(
        read.request.params.has("cursor")
          ? []
          : nodes.map((parentNode, i) => ({
              _id: `child_${i}`,
              parentNode,
              cursor: `cursor_${i}`,
            })),
      );
    }
    answered += reads.length;
  }
  return answered;
}

/**
 * Answers the Launch page's reads of the shown launch's status
 * (`GET /api/launches/status?ids=…`, `LaunchOutcome`) with `status`, or with
 * the launch still running. Returns how many reads it answered.
 */
export function answerLaunchStatus(
  controller: HttpTestingController,
  status: object | null = null,
): number {
  const reads = controller.match(
    (r) => r.method === "GET" && r.url === "/api/launches/status",
  );
  for (const read of reads) {
    // the launch ended on an earlier answer, which drops the other reads
    if (read.cancelled) {
      continue;
    }
    const _id = read.request.params.get("ids");
    read.flush([status ?? { _id, status: "running", activeUntil: null }]);
  }
  return reads.length;
}
