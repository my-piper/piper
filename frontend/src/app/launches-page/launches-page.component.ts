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
  ],
})
export class LaunchesPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly filter = input.required<LaunchesFilter>();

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

  /** The route's launches with the chosen status. */
  readonly listFilter = computed(() => {
    const status = this.status();
    return new LaunchesFilter({
      ...this.filter(),
      ...(status !== "all" && { status }),
    });
  });

  readonly statusControl = new FormControl<StatusChoice>(this.status(), {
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

  constructor() {
    this.route.queryParamMap
      .pipe(
        map((params) => choiceOf(params.get(STATUS_PARAM))),
        takeUntilDestroyed(),
      )
      .subscribe((choice) =>
        this.statusControl.setValue(choice, { emitEvent: false }),
      );

    // the URL keeps the choice, so a reload or a link shows the same list
    this.statusControl.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((choice) =>
        this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { [STATUS_PARAM]: choice === "all" ? null : choice },
          queryParamsHandling: "merge",
        }),
      );
  }
}
