import { routeObject } from "src/app/utils/route";
import { Component, computed, inject, input } from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import {
  TuiChevron,
  TuiDataListWrapper,
  TuiSegmented,
  TuiSelect,
} from "@taiga-ui/kit";
import { TuiLink } from "@taiga-ui/core";
import { map } from "rxjs";
import { LaunchesFilter, LaunchStatusValue } from "src/models/launch";
import { Project } from "src/models/project";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import { LaunchesComponent } from "../launches/launches.component";

/** The `status` query parameter: one status, or all of them. */
export const STATUS_PARAM = "status";

/** The picker's choices, `all` for no status filter. */
export type StatusChoice = "all" | LaunchStatusValue;

export const STATUS_CHOICES: readonly StatusChoice[] = [
  "all",
  "running",
  "stalled",
  "done",
  "error",
  "interrupted",
];

function choiceOf(param: string | null): StatusChoice {
  return STATUS_CHOICES.includes(param as StatusChoice)
    ? (param as StatusChoice)
    : "all";
}

/** The `origin` query parameter: top-level launches, Child Launches or both. */
export const ORIGIN_PARAM = "origin";

/**
 * Direct launches were started by a user, the API, MCP or a schedule; called
 * ones are Child Launches, started by another pipeline's deploy node.
 */
export type OriginChoice = "all" | "direct" | "called";

export const ORIGIN_CHOICES: readonly OriginChoice[] = [
  "all",
  "direct",
  "called",
];

/** The `parent` of the launches an origin lists. */
const PARENT_OF: Record<OriginChoice, string> = {
  all: "any",
  direct: "null",
  called: "child",
};

function originOf(param: string | null): OriginChoice {
  return ORIGIN_CHOICES.includes(param as OriginChoice)
    ? (param as OriginChoice)
    : "all";
}

@Component({
  selector: "app-launches-page",
  templateUrl: "./launches-page.component.html",
  styleUrls: ["./launches-page.component.scss"],
  imports: [
    RoutedDialogComponent,
    RouterLink,
    LaunchesComponent,
    ReactiveFormsModule,
    TuiSegmented,
    TuiSelect,
    TuiChevron,
    TuiDataListWrapper,
    TuiLink,
  ],
})
export class LaunchesPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly filter = input.required<LaunchesFilter>();

  /** Whether the page offers the origin filter (route data). */
  readonly originFilter = input(false);

  /** Narrower cards, beside the Playground form (route data). */
  readonly compact = input(false);

  /** The Project the launches belong to, resolved by a parent route. */
  readonly project = input<Project | undefined, unknown>(undefined, {
    transform: routeObject<Project>,
  });

  /** From a Deploy's calls back to the Project's launches. */
  readonly allLaunches = computed(() => [
    "/projects",
    this.project()?._id,
    "launches",
  ]);

  readonly choices = STATUS_CHOICES;

  /** The status in the URL (`?status=`), `all` without a valid one. */
  readonly status = toSignal(
    this.route.queryParamMap.pipe(
      map((params) => choiceOf(params.get(STATUS_PARAM))),
    ),
    { requireSync: true },
  );

  readonly origins = ORIGIN_CHOICES;

  /** The origin in the URL (`?origin=`), `all` without a valid one. */
  readonly origin = toSignal(
    this.route.queryParamMap.pipe(
      map((params) => originOf(params.get(ORIGIN_PARAM))),
    ),
    { requireSync: true },
  );

  /** The route's launches with the chosen status and origin. */
  readonly listFilter = computed(() => {
    const status = this.status();
    return new LaunchesFilter({
      ...this.filter(),
      ...(this.originFilter() && { parent: PARENT_OF[this.origin()] }),
      ...(status !== "all" && { status }),
    });
  });

  readonly statusControl = new FormControl<StatusChoice>(this.status(), {
    nonNullable: true,
  });

  readonly originControl = new FormControl<OriginChoice>(this.origin(), {
    nonNullable: true,
  });

  private readonly texts: Record<StatusChoice, string> = {
    all: $localize`:@@label.all:All`,
    running: $localize`:@@label.launch_running:Running`,
    stalled: $localize`:@@label.launch_stalled:Stalled`,
    done: $localize`:@@label.launch_done:Done`,
    error: $localize`:@@label.launch_failed:Failed`,
    interrupted: $localize`:@@label.launch_interrupted:Interrupted`,
  };

  readonly label = (choice: StatusChoice) => this.texts[choice];

  private readonly originTexts: Record<OriginChoice, string> = {
    all: $localize`:@@label.all:All`,
    direct: $localize`:@@label.launch_direct:Direct`,
    called: $localize`:@@label.launch_called:Called`,
  };

  readonly originLabel = (choice: OriginChoice) => this.originTexts[choice];

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const options = { emitEvent: false };
      this.statusControl.setValue(choiceOf(params.get(STATUS_PARAM)), options);
      this.originControl.setValue(originOf(params.get(ORIGIN_PARAM)), options);
    });

    // the URL keeps the choices, so a reload or a link shows the same list
    this.statusControl.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((choice) => this.keep(STATUS_PARAM, choice));
    this.originControl.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((choice) => this.keep(ORIGIN_PARAM, choice));
  }

  private keep(param: string, choice: string) {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [param]: choice === "all" ? null : choice },
      queryParamsHandling: "merge",
    });
  }
}
