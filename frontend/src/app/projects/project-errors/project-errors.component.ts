import { DatePipe } from "@angular/common";
import {
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { takeUntilDestroyed, toObservable } from "@angular/core/rxjs-interop";
import { RouterLink } from "@angular/router";
import {
  TuiButton,
  TuiLoader,
  TuiNotification,
  TuiTitle,
} from "@taiga-ui/core";
import { TuiSegmented } from "@taiga-ui/kit";
import { TuiHeader } from "@taiga-ui/layout";
import {
  EMPTY,
  Observable,
  catchError,
  defer,
  finalize,
  map,
  switchMap,
  tap,
} from "rxjs";
import { DisplayError } from "src/models/errors";
import { Launch, LaunchesFilter } from "src/models/launch";
import { Project } from "src/models/project";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { HttpService } from "src/services/http.service";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { RunsBreakdown } from "../runs-breakdown";

/** How far back the drawer lists errors; errors are kept for 7 days. */
export type ErrorsWindow = "24h" | "7d";
/** Which Launches: all, top-level (UI, API, MCP) or Child Launches. */
export type ErrorsOrigin = "all" | "direct" | "called";

const WINDOW_HOURS: Record<ErrorsWindow, number> = { "24h": 24, "7d": 24 * 7 };
const PARENT: Record<ErrorsOrigin, string> = {
  all: "any",
  direct: "null",
  called: "child",
};

/** A Launch's error as the drawer lists it. */
export type ErrorLine = {
  message: string;
  // the failed Node, when the Launch recorded it (#784)
  node?: string;
  // the Child Launch whose failure failed the Node
  child?: string;
};

/** The errors of a Launch, with their Nodes when it recorded them. */
export function errorLines(launch: Launch): ErrorLine[] {
  if (launch.failures?.length > 0) {
    return launch.failures.map(({ node, message, child }) => ({
      node,
      message,
      child,
    }));
  }
  return (launch.errors ?? []).map((message) => ({ message }));
}

/**
 * A Project's failed Launches, direct and called, in the projects list's
 * drawer (#784): newest first, a page at a time.
 */
@Component({
  selector: "app-project-errors",
  templateUrl: "./project-errors.component.html",
  styleUrls: ["./project-errors.component.scss"],
  imports: [
    DatePipe,
    I18nPipe,
    RouterLink,
    TuiButton,
    TuiHeader,
    TuiLoader,
    TuiNotification,
    TuiSegmented,
    TuiTitle,
  ],
})
export class ProjectErrorsComponent {
  private readonly http = inject(HttpService);

  readonly project = input.required<Project>();
  readonly breakdown = input<RunsBreakdown | undefined>();
  readonly closed = output<void>();

  readonly windows: ErrorsWindow[] = ["24h", "7d"];
  readonly origins: ErrorsOrigin[] = ["all", "direct", "called"];
  readonly window = signal<ErrorsWindow>("24h");
  readonly origin = signal<ErrorsOrigin>("all");
  private readonly refreshes = signal(0);

  readonly launches = signal<Launch[]>([]);
  readonly loading = signal(false);
  readonly error = signal<DisplayError | null>(null);
  // the last page was full: there may be more after it
  readonly hasMore = signal(false);
  // the error messages shown whole, by "<launch>:<index>"
  readonly expanded = signal(new Set<string>());

  private readonly query = computed(() => ({
    project: this.project()._id,
    window: this.window(),
    origin: this.origin(),
    refresh: this.refreshes(),
  }));
  // the time the shown pages count from, fixed when the first one loads
  private since = "";

  constructor() {
    toObservable(this.query)
      .pipe(
        tap(() => {
          this.launches.set([]);
          this.since = new Date(
            Date.now() - WINDOW_HOURS[this.window()] * 3_600_000,
          ).toISOString();
        }),
        switchMap(() => this.page()),
        takeUntilDestroyed(),
      )
      .subscribe((launches) => this.append(launches));
  }

  readonly lines = errorLines;

  setWindow(index: number) {
    this.window.set(this.windows[index]);
  }

  setOrigin(index: number) {
    this.origin.set(this.origins[index]);
  }

  refresh() {
    this.refreshes.update((n) => n + 1);
  }

  loadMore() {
    const cursor = this.launches().at(-1)?.cursor;
    if (cursor) {
      this.page(cursor).subscribe((launches) => this.append(launches));
    }
  }

  toggle(key: string) {
    this.expanded.update((keys) => {
      const next = new Set(keys);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  }

  /** The node's title in the Launch's pipeline, or its id. */
  nodeTitle(launch: Launch, node: string): string {
    return launch.pipeline?.nodes?.get(node)?.title ?? node;
  }

  // a page, loading from when it is subscribed: switchMap ends the previous
  // page (its finalize) before it starts the next
  private page(cursor?: string): Observable<Launch[]> {
    return defer(() => this.request(cursor));
  }

  // not a resource: pages are appended by cursor
  private request(cursor?: string): Observable<Launch[]> {
    this.loading.set(true);
    this.error.set(null);
    const filter = mapTo(
      {
        project: this.project()._id,
        status: "error",
        parent: PARENT[this.origin()],
        since: this.since,
        cursor,
        limit: PAGE_SIZE,
      },
      LaunchesFilter,
    );
    // a failed page shows its error and leaves the stream open for a refresh
    return this.http.get("launches", toPlain(filter)).pipe(
      map((arr) => (arr as object[]).map((e) => toInstance(e, Launch))),
      catchError((err: { error: DisplayError }) => {
        this.error.set(err.error);
        return EMPTY;
      }),
      finalize(() => this.loading.set(false)),
    );
  }

  private append(launches: Launch[]) {
    this.launches.update((listed) => [...listed, ...launches]);
    this.hasMore.set(launches.length >= PAGE_SIZE);
  }
}

// the Launches one page asks for; a shorter page is the last
const PAGE_SIZE = 20;
