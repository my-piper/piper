import {
  DestroyRef,
  Signal,
  WritableSignal,
  computed,
  inject,
  signal,
} from "@angular/core";
import { EMPTY, Observable, Subscription, expand, reduce } from "rxjs";
import { DisplayError } from "src/models/errors";

export interface CursorPagerOptions<T> {
  /**
   * Reads one page of at most `limit` items: the first one without a
   * `cursor`, else the items after it.
   */
  fetch: (cursor: string | undefined, limit: number) => Observable<T[]>;
  /** The page size sent as `limit`; a shorter page is the last one. */
  limit: number;
  /** An item's cursor; its `cursor` field by default. */
  cursorOf?: (item: T) => string | undefined;
  /** Called with each page once it is in the list. */
  onPage?: (page: T[]) => void;
  /** Called with the error of a failed load, as `HttpService` maps it. */
  onError?: (error: DisplayError) => void;
}

function cursorOf<T>(
  item: T,
  { cursorOf: read }: Pick<CursorPagerOptions<T>, "cursorOf">,
): string | undefined {
  return read ? read(item) : (item as { cursor?: string }).cursor;
}

/** Reads a whole list, page after page, and answers all of its items once. */
export function readAllPages<T>(
  options: Pick<CursorPagerOptions<T>, "fetch" | "limit" | "cursorOf">,
): Observable<T[]> {
  const { fetch, limit } = options;
  return fetch(undefined, limit).pipe(
    expand((page) => {
      const cursor =
        page.length >= limit ? cursorOf(page.at(-1), options) : undefined;
      return cursor ? fetch(cursor, limit) : EMPTY;
    }),
    reduce((items, page) => [...items, ...page], [] as T[]),
  );
}

/**
 * A list read page by page by a keyset cursor (ADR 0028): it asks for `limit`
 * items, appends each page and stops after one shorter than `limit`. Only a
 * list whose length is an exact multiple of `limit` costs one more request.
 *
 * Create it in an injection context (a field initializer): it drops a pending
 * request when its owner is destroyed.
 */
export class CursorPager<T> {
  /**
   * The loaded items. The owner may change them in place of a reload (put a
   * created item in front, drop a deleted one); the next page follows the
   * cursor of whichever item is last then.
   */
  readonly items: WritableSignal<T[]> = signal<T[]>([]);

  private readonly state = {
    loading: signal(false),
    more: signal(false),
    failed: signal(false),
  };
  readonly loading: Signal<boolean> = this.state.loading.asReadonly();
  /** The last page was full: a further one may follow. */
  readonly more: Signal<boolean> = this.state.more.asReadonly();
  /** The last load failed: the list says nothing about what exists. */
  readonly failed: Signal<boolean> = this.state.failed.asReadonly();
  /** A further page may follow and none is being read. */
  readonly canLoadMore: Signal<boolean> = computed(
    () => this.more() && !this.loading(),
  );

  private request?: Subscription;

  constructor(private readonly options: CursorPagerOptions<T>) {
    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
  }

  /** Reads the first page, which replaces the list; drops a pending request. */
  reload() {
    this.load(undefined);
  }

  /**
   * Starts the list over for a new query: drops the items, their cursor and a
   * pending request, then reads the first page.
   */
  reset() {
    this.request?.unsubscribe();
    this.items.set([]);
    this.state.more.set(false);
    this.state.failed.set(false);
    this.load(undefined);
  }

  /** Reads the page after the last item, unless one is being read or none follows. */
  loadMore() {
    if (!this.canLoadMore()) {
      return;
    }
    const last = this.items().at(-1);
    const cursor =
      last === undefined ? undefined : cursorOf(last, this.options);
    // an item without a cursor has no next page after it: loading again
    // would start over
    if (cursor) {
      this.load(cursor);
    }
  }

  private load(cursor: string | undefined) {
    const { fetch, limit, onPage, onError } = this.options;
    const { loading, more, failed } = this.state;
    this.request?.unsubscribe();
    loading.set(true);

    this.request = fetch(cursor, limit).subscribe({
      next: (page) => {
        loading.set(false);
        failed.set(false);
        more.set(page.length >= limit);
        this.items.update((items) => (cursor ? [...items, ...page] : page));
        onPage?.(page);
      },
      error: (error: DisplayError) => {
        loading.set(false);
        failed.set(true);
        onError?.(error);
      },
      // a request may end without an answer (HttpService after a 401)
      complete: () => loading.set(false),
    });
  }
}
