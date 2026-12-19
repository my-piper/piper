import { DatePipe, PercentPipe } from "@angular/common";
import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from "@angular/core";
import { rxResource, toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiButton, TuiLink } from "@taiga-ui/core";
import { TuiChip, TuiSegmented, TuiSkeleton } from "@taiga-ui/kit";
import { map } from "rxjs";
import {
  ErrorGroup,
  ErrorOrigin,
  ProjectErrors,
} from "src/models/error-groups";
import { Project } from "src/models/project";
import {
  isHourly,
  spanOf,
  STATS_PERIODS,
  StatsPeriod,
} from "src/models/project-stats";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { HttpService } from "src/services/http.service";
import { ProjectErrorsFeed } from "src/services/project-errors-feed";
import { toInstance } from "src/utils/models";
import {
  ORIGIN_CHOICES,
  ORIGIN_PARAM,
  OriginChoice,
} from "../launches-page/launches-page.component";
import { PERIOD_LABELS } from "../project-stats/project-stats.component";
import { ErrorGroupLaunchesComponent } from "./error-group-launches.component";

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

/** What identifies an Error Group in the list. */
function groupKey({ node, signature, kind }: ErrorGroup): string {
  return `${node}\n${kind}\n${signature}`;
}

/**
 * Loaded groups with the query they answer: captions and the drill-down read
 * this, so groups kept after a failed reload keep their own period and
 * origin. `since` is the period's first instant as the backend counted it;
 * `version` tells the open drill-downs to read their Launches again.
 */
type Loaded = {
  errors: ProjectErrors;
  period: StatsPeriod;
  parent: string;
  since: string;
  version: number;
};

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
  private readonly feed = inject(ProjectErrorsFeed);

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
  private readonly loaded = rxResource({
    params: () => ({
      project: this.project()._id,
      period: this.period(),
      origin: this.origin(),
      version: this.feed.version(),
    }),
    stream: ({ params: { project, period, origin, version } }) =>
      this.http.get(`projects/${project}/errors`, { period, origin }).pipe(
        map((json): Loaded => {
          const errors = toInstance(json as object, ProjectErrors);
          return {
            errors,
            period,
            parent: PARENT_OF[origin],
            since: errors.since.toISOString(),
            version,
          };
        }),
      ),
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
    const { errors } = shown;
    const nodes = this.project().pipeline?.nodes;
    return errors.groups.map((group) => {
      const current = group.node ? nodes?.get(group.node) : undefined;
      return {
        group,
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

  /** Reads the groups, the open groups' Launches and the tab badge again. */
  refresh() {
    this.feed.refresh();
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
