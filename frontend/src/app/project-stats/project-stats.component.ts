import {
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
  input,
} from "@angular/core";
import { rxResource } from "@angular/core/rxjs-interop";
import { addDays, format, parseISO } from "date-fns";
import { delay, map } from "rxjs";
import {
  DailyRuns,
  HourlyRuns,
  isHourly,
  ProjectStats,
  spanOf,
  STATS_PERIODS,
  StatsPeriod,
} from "src/models/project-stats";
import { accessOf, Project } from "src/models/project";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { ProjectSettingsDialog } from "src/services/project-settings-dialog";
import { UI_DELAY } from "src/consts/ui";
import { toInstance } from "src/utils/models";
import { breachesLabel, formatSla, slaPercent } from "src/utils/sla";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiLink } from "@taiga-ui/core";
import { ProjectCallsComponent } from "../project-calls/project-calls.component";
import {
  DatePipe,
  DecimalPipe,
  NgTemplateOutlet,
  PercentPipe,
} from "@angular/common";
import { RunDurationPipe } from "src/pipes/run-duration";
import { RouterLink } from "@angular/router";

const DAY_FORMAT = "yyyy-MM-dd";
const HOUR_MS = 3_600_000;

// the button and the "last …" caption of each period
export const PERIOD_LABELS: Record<
  StatsPeriod,
  { label: string; caption: string }
> = {
  "24h": {
    label: "24 hours",
    caption: "last 24 hours",
  },
  "3d": {
    label: "3 days",
    caption: "last 3 days",
  },
  "7d": {
    label: "7 days",
    caption: "last 7 days",
  },
  "30d": {
    label: "30 days",
    caption: "last 30 days",
  },
  "90d": {
    label: "90 days",
    caption: "last 90 days",
  },
};

// a column of the runs chart: a day or an hour
export type RunsBar = {
  key: string;
  label: string;
  runs: DailyRuns | HourlyRuns;
};

// every day of the period, including days without runs
export function fillDays(
  daily: DailyRuns[],
  days: number,
  today = new Date(),
): DailyRuns[] {
  const known = new Map(daily.map((d) => [d.day, d]));
  return Array.from({ length: days }, (_, i) => {
    const day = format(addDays(today, i - days + 1), DAY_FORMAT);
    return known.get(day) ?? new DailyRuns({ day });
  });
}

// every hour of the period, the current one last, including hours without
// runs; hours are counted in UTC like the backend's buckets
export function fillHours(
  hourly: HourlyRuns[],
  hours: number,
  now = new Date(),
): HourlyRuns[] {
  const known = new Map(hourly.map((h) => [h.hour.getTime(), h]));
  const current = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  return Array.from({ length: hours }, (_, i) => {
    const hour = current - (hours - 1 - i) * HOUR_MS;
    return known.get(hour) ?? new HourlyRuns({ hour: new Date(hour) });
  });
}

function toBars(stats: ProjectStats): RunsBar[] {
  const span = spanOf(stats.period);
  return isHourly(stats.period)
    ? fillHours(stats.hourly, span).map((runs) => ({
        key: runs.hour.toISOString(),
        label: format(runs.hour, "MMM d, HH:mm"),
        runs,
      }))
    : fillDays(stats.daily, span).map((runs) => ({
        key: runs.day,
        label: format(parseISO(runs.day), "MMM d"),
        runs,
      }));
}

@Component({
  selector: "app-project-stats",
  templateUrl: "./project-stats.component.html",
  styleUrls: ["./project-stats.component.scss"],
  imports: [
    ProjectCallsComponent,
    DecimalPipe,
    PercentPipe,
    DatePipe,
    NgTemplateOutlet,
    RunDurationPipe,
    RouterLink,
    TuiTable,
    TuiLink,
  ],
})
export class ProjectStatsComponent {
  private readonly http = inject(HttpService);
  private readonly projectManager = inject(ProjectManager);
  private readonly settings = inject(ProjectSettingsDialog);

  periods = STATS_PERIODS;
  labels = PERIOD_LABELS;

  readonly project = input.required<Project>();
  readonly period = signal<StatsPeriod>("24h");

  /** The Project's SLA: the settings change it in place (`edits`). */
  private readonly slaSeconds = computed(() => {
    this.projectManager.edits();
    return this.project().slaSeconds ?? null;
  });
  /** Whether the user may set the SLA. */
  readonly canEditSla = computed(() => accessOf(this.project()).editSla);

  private readonly loaded = rxResource({
    // another SLA judges the same Launches anew
    params: () => ({
      project: this.project()._id,
      period: this.period(),
      sla: this.slaSeconds(),
    }),
    stream: ({ params: { project, period } }) =>
      this.http.get(`projects/${project}/stats`, { period }).pipe(
        delay(UI_DELAY),
        map((json) => toInstance(json as object, ProjectStats)),
      ),
  });

  /** The last stats loaded: they stay, dimmed, while another period loads. */
  readonly stats = linkedSignal<ProjectStats | undefined, ProjectStats | null>({
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (stats, previous) => stats ?? previous?.value ?? null,
  });
  readonly loading = this.loaded.isLoading;
  readonly error = computed(() => this.loaded.error() as Error | undefined);

  readonly hourly = computed(() => {
    const stats = this.stats();
    return !!stats && isHourly(stats.period);
  });
  readonly bars = computed(() => {
    const stats = this.stats();
    return stats ? toBars(stats) : [];
  });
  readonly maxRuns = computed(() =>
    Math.max(0, ...this.bars().map((b) => b.runs.runs)),
  );

  formatSla = formatSla;
  slaPercent = slaPercent;
  breachesLabel = breachesLabel;

  openSettings() {
    this.settings.open.set(true);
  }

  select(period: StatsPeriod) {
    this.period.set(period);
  }

  // share of the chart height, in percents
  height(runs: number): number {
    const max = this.maxRuns();
    return max > 0 ? (runs * 100) / max : 0;
  }

  // an arrow function: the calls component calls it for the Project's nodes
  nodeTitle = (id: string): string =>
    this.project().pipeline.nodes.get(id)?.title ?? id;
}
