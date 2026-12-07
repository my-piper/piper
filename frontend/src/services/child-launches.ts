import { inject, Injectable } from "@angular/core";
import {
  catchError,
  debounceTime,
  EMPTY,
  expand,
  map,
  Observable,
  reduce,
  shareReplay,
  startWith,
  switchMap,
} from "rxjs";
import { HttpService } from "src/services/http.service";
import { LaunchFeeds } from "src/services/launch-feeds";

/** How long node state changes settle before the children are read again. */
export const CHILDREN_DEBOUNCE = 1000;

type Listed = { parentNode?: string; cursor?: string };

/**
 * The nodes of a launch that started Child Launches, whether a deploy node
 * or a script (`createNested`, `{ __type: "launch" }`, #753). Read from the
 * stored launches, which outlive the live state, once and again whenever a
 * watched node's state changes. Provided beside `LaunchFeeds` by the canvas.
 */
@Injectable()
export class ChildLaunches {
  private readonly http = inject(HttpService);
  private readonly feeds = inject(LaunchFeeds);

  private readonly nodes = new Map<string, Observable<ReadonlySet<string>>>();

  /** The ids of the nodes that started children, while subscribed. */
  of(launch: string): Observable<ReadonlySet<string>> {
    let nodes = this.nodes.get(launch);
    if (!nodes) {
      nodes = this.follow(launch).pipe(
        shareReplay({ bufferSize: 1, refCount: true }),
      );
      this.nodes.set(launch, nodes);
    }
    return nodes;
  }

  private follow(launch: string): Observable<ReadonlySet<string>> {
    return new Observable<void>((subscriber): (() => void) => {
      const feed = this.feeds.open(launch);
      const changes = feed.changes
        .pipe(map((): void => undefined))
        .subscribe(subscriber);
      return (): void => {
        changes.unsubscribe();
        feed.release();
      };
    }).pipe(
      debounceTime(CHILDREN_DEBOUNCE),
      startWith(undefined),
      switchMap(() => this.load(launch)),
    );
  }

  // every page of the launch's children, newest first
  private load(launch: string): Observable<ReadonlySet<string>> {
    const page = (cursor?: string) =>
      this.http.get("launches", {
        parent: launch,
        ...(cursor && { cursor }),
      }) as Observable<Listed[]>;

    return page().pipe(
      expand((listed) => {
        const cursor = listed.at(-1)?.cursor;
        return listed.length > 0 && cursor ? page(cursor) : EMPTY;
      }),
      reduce((nodes, listed) => {
        for (const { parentNode } of listed) {
          if (parentNode) {
            nodes.add(parentNode);
          }
        }
        return nodes;
      }, new Set<string>()),
      catchError(() => EMPTY),
    );
  }
}
