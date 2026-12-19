import { DatePipe, PercentPipe } from "@angular/common";
import {
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from "@angular/core";
import {
  rxResource,
  takeUntilDestroyed,
  toSignal,
} from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiButton, TuiLink } from "@taiga-ui/core";
import { TuiChip, TuiSegmented, TuiSkeleton } from "@taiga-ui/kit";
import { debounceTime, filter, map } from "rxjs";
import { USER_ROOM } from "src/consts/rooms";
import {
  ErrorGroup,
  ErrorOrigin,
  ProjectErrors,
} from "src/models/error-groups";
import { LaunchEndedEvent } from "src/models/events";
import { Project } from "src/models/project";
import {
  isHourly,
  spanOf,
  STATS_PERIODS,
  StatsPeriod,
} from "src/models/project-stats";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { HttpService } from "src/services/http.service";
import { LiveService } from "src/services/live.service";
import { MeManager } from "src/services/me.service";
import { toInstance } from "src/utils/models";
import {
  ORIGIN_CHOICES,
  ORIGIN_PARAM,
  OriginChoice,
} from "../launches-page/launches-page.component";
import { PERIOD_LABELS } from "../project-stats/project-stats.component";
import { ErrorGroupLaunchesComponent } from "./error-group-launches.component";

/** How long after a failed Launch ends the groups are read again. */
export const ERRORS_REFETCH_DELAY = 10_000;

/** The `parent` of the Launches an origin counts, as GET /api/launches takes it. */
export const PARENT_OF: Record<OriginChoice, string> = {
  all: "any",
  direct: "null",
  called: "child",
};

const ORIGIN_TEXTS: Record<OriginChoice, string> = {
  all: "All",
  direct: "Direct",
  called: "Called",
};

const ERROR_ORIGIN_TEXTS: Record<ErrorOrigin, string> = {
  ui: "UI",
  draft: "Draft test",
  api: "API",
  mcp: "MCP",
  child: "Called",
};

function originOf(param: string | null): OriginChoice {
  return ORIGIN_CHOICES.includes(param as OriginChoice)
    ? (param as OriginChoice)
    : "all";
}

/** The days a period reaches back: a period of hours is within one day. */
export function periodDays(period: StatsPeriod): number {
  return isHourly(period) ? 1 : spanOf(period);
}

/**
 * The period's first instant, as the backend counts it: the start of the
 * hour 23 hours ago for 24h, the start of the day N−1 days ago for N days.
 */
export function periodStart(period: StatsPeriod, now = new Date()): Date {
  const start = new Date(now);
  if (isHourly(period)) {
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() - (spanOf(period) - 1));
  } else {
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (spanOf(period) - 1));
  }
  return start;
}

/** What identifies an Error Group in the list. */
function groupKey({ node, signature, kind }: ErrorGroup): string {
  return `${node}\n${kind}\n${signature}`;
}

type Loaded = { errors: ProjectErrors; since: string };

/**
 * The Project's Errors tab (#994): its failed Launches grouped by the node
 * and the Error Signature that failed them, over a period and an origin.
 * A row opens the group's Launches.
 */
@Component({
  selector: "app-project-errors",
  templateUrl: "./project-errors.component.html",
  styleUrls: ["./project-errors.component.scss"],
  imports: [
    DatePipe,
    PercentPipe,
    I18nPipe,
    RouterLink,
    TuiButton,
    TuiChip,
    TuiLink,
    TuiSegmented,
    TuiSkeleton,
    TuiTable,
    ErrorGroupLaunchesComponent,
  ],
})
export class ProjectErrorsComponent {
  private readonly http = inject(HttpService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly live = inject(LiveService);
  private readonly me = inject(MeManager);
  private readonly destroyRef = inject(DestroyRef);

  readonly project = input.required<Project>();

  readonly period = signal<StatsPeriod>("24h");
  readonly labels = PERIOD_LABELS;
  readonly origins = ORIGIN_CHOICES;
  readonly originLabel = (choice: OriginChoice) => ORIGIN_TEXTS[choice];
  readonly errorOrigin = (origin: ErrorOrigin) =>
    ERROR_ORIGIN_TEXTS[origin] ?? origin;

  /** The origin in the URL (`?origin=`), `all` without a valid one. */
  readonly origin = toSignal(
    this.route.queryParamMap.pipe(
      map((params) => originOf(params.get(ORIGIN_PARAM))),
    ),
    { requireSync: true },
  );
  readonly parent = computed(() => PARENT_OF[this.origin()]);

  private readonly refreshes = signal(0);

  private readonly loaded = rxResource({
    params: () => ({
      project: this.project()._id,
      period: this.period(),
      origin: this.origin(),
      refresh: this.refreshes(),
    }),
    stream: ({ params: { project, period, origin } }) => {
      // fixed now, so a group's Launches count from where it did
      const since = periodStart(period).toISOString();
      return this.http
        .get(`projects/${project}/errors`, { period, origin })
        .pipe(
          map(
            (json): Loaded => ({
              errors: toInstance(json as object, ProjectErrors),
              since,
            }),
          ),
        );
    },
  });

  /** The last groups loaded: they stay, dimmed, while others load. */
  readonly shown = linkedSignal<Loaded | undefined, Loaded | null>({
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (loaded, previous) => loaded ?? previous?.value ?? null,
  });
  readonly loading = this.loaded.isLoading;
  readonly error = computed(
    () => this.loaded.error() as { message?: string } | undefined,
  );

  /** The periods the Launch retention keeps; all until it is known. */
  readonly periods = computed(() => {
    const keepDays = this.shown()?.errors.keepDays;
    return STATS_PERIODS.filter(
      (p) => keepDays === undefined || periodDays(p) <= keepDays,
    );
  });

  readonly rows = computed(() => {
    const shown = this.shown();
    if (!shown) {
      return [];
    }
    const { errors, since } = shown;
    const nodes = this.project().pipeline?.nodes;
    return errors.groups.map((group) => {
      const current = group.node ? nodes?.get(group.node) : undefined;
      return {
        group,
        // a refresh opens the rows again with the new period start
        key: `${groupKey(group)}\n${since}`,
        id: groupKey(group),
        // the canvas with the node's drawer; only for a node it still has
        canvas: current
          ? this.router.parseUrl(
              `/projects/${encodeURIComponent(this.project()._id)}/(right:nodes/${encodeURIComponent(group.node)})`,
            )
          : null,
        title: group.node
          ? group.nodeTitle || current?.title || group.node
          : "Launch",
        share:
          errors.failedLaunches > 0
            ? group.launches / errors.failedLaunches
            : 0,
      };
    });
  });

  /** The groups whose Launches are open, by group key. */
  readonly expanded = signal(new Set<string>());

  constructor() {
    this.destroyRef.onDestroy(
      this.live.subscribe(USER_ROOM(this.me.current()._id)),
    );
    // a failed Launch may join a group: read them again 10 s after the last
    this.live
      .onEvent<object>("launch_ended")
      .pipe(
        map((json) => toInstance(json, LaunchEndedEvent)),
        filter(({ status }) => status === "error"),
        debounceTime(ERRORS_REFETCH_DELAY),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.refresh());
  }

  setPeriod(index: number) {
    this.period.set(this.periods()[index]);
  }

  /** Keeps the origin in the URL, so a reload or a link shows the same. */
  setOrigin(index: number) {
    const choice = this.origins[index];
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [ORIGIN_PARAM]: choice === "all" ? null : choice },
      queryParamsHandling: "merge",
    });
  }

  refresh() {
    this.refreshes.update((n) => n + 1);
  }

  toggle(id: string) {
    this.expanded.update((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  }
}
