import {
  Component,
  DestroyRef,
  OnInit,
  TemplateRef,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from "@angular/core";
import { DatePipe } from "@angular/common";
import { RouterLink } from "@angular/router";
import { TuiButton, TuiIcon } from "@taiga-ui/core";
import { Launch } from "src/models/launch";
import { LaunchRun } from "src/models/launch-run";
import { TopbarService } from "src/services/topbar.service";
import {
  BreadcrumbsComponent,
  Crumb,
} from "../breadcrumbs/breadcrumbs.component";
import { TeamBadgeComponent } from "src/app/team-badge/team-badge.component";
import { launchSource } from "src/utils/launch-source";
import { LaunchState, NodeProgress } from "src/utils/launch-state";
import { runInterruptCause } from "src/utils/interrupt-cause";
import { formatSla, overSlaMs } from "src/utils/sla";
import { RunDurationPipe } from "src/pipes/run-duration";
import { UserNamePipe } from "src/pipes/user-name";

/** Remembers whether the card is open, per browser. */
export const LAUNCH_INFO_KEY = "launch_info";

function readExpanded(): boolean {
  try {
    return localStorage.getItem(LAUNCH_INFO_KEY) !== "collapsed";
  } catch {
    return true;
  }
}

/**
 * The Launch page's own parts (#377): breadcrumbs in the app top bar
 * (Pipelines > project > Launches > start time) and a collapsible card on the
 * canvas with when, by whom and how the Launch ran.
 */
@Component({
  selector: "app-launch-info",
  templateUrl: "./launch-info.component.html",
  styleUrls: ["./launch-info.component.scss"],
  imports: [
    BreadcrumbsComponent,
    DatePipe,
    RouterLink,
    RunDurationPipe,
    TeamBadgeComponent,
    TuiButton,
    TuiIcon,
    UserNamePipe,
  ],
})
export class LaunchInfoComponent implements OnInit {
  private readonly topbar = inject(TopbarService);
  private readonly destroyRef = inject(DestroyRef);

  readonly launch = input.required<Launch>();
  /** The state the canvas sees, as in the top bar pill. */
  readonly state = input<LaunchState | null>(null);
  /** The running or recorded duration, as in the top bar pill. */
  readonly elapsed = input<string | null>(null);
  /** The recorded run, once the Launch finished. */
  readonly run = input<LaunchRun | null>(null);
  readonly progress = input<NodeProgress | null>(null);

  readonly crumbsRef = viewChild.required<TemplateRef<unknown>>("crumbs");

  /** Pipelines, then the Launch's Project and its launches when it has one. */
  readonly trail = computed((): Crumb[] => {
    const project = this.launch().project;
    const crumbs: Crumb[] = [
      {
        label: "Pipelines",
        link: "/projects",
        queryParams: { folder: null },
      },
    ];
    if (project?._id) {
      crumbs.push(
        {
          label: project.title,
          link: ["/projects", project._id],
          shrink: true,
        },
        {
          label: "Launches",
          link: ["/projects", project._id, "launches"],
        },
      );
    }
    return crumbs;
  });

  readonly expanded = signal(readExpanded());
  readonly copied = signal(false);
  readonly source = computed(() => launchSource(this.launch()));
  readonly errors = computed(() => this.launch().errors?.length ?? 0);
  /** Why the Launch was interrupted, once its run is recorded with a cause. */
  readonly interruptCause = computed(() => runInterruptCause(this.run()));

  /** How far it ran over its Project's current SLA, else null (#1180). */
  readonly overSla = computed(() =>
    overSlaMs(this.run(), this.launch().project?.slaSeconds),
  );
  readonly sla = computed(() =>
    formatSla(this.launch().project?.slaSeconds ?? 0),
  );

  ngOnInit() {
    const crumbs = this.crumbsRef();
    this.topbar.set(crumbs);
    this.destroyRef.onDestroy(() => this.topbar.clear(crumbs));
  }

  toggle() {
    const expanded = !this.expanded();
    this.expanded.set(expanded);
    try {
      localStorage.setItem(
        LAUNCH_INFO_KEY,
        expanded ? "expanded" : "collapsed",
      );
    } catch {
      // The state just lasts until reload.
    }
  }

  async copyId() {
    try {
      await navigator.clipboard.writeText(this.launch()._id);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    } catch {
      // No clipboard access: the id stays selectable.
    }
  }
}
