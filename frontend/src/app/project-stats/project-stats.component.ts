import {
  ChangeDetectorRef,
  Component,
  OnInit,
  ChangeDetectionStrategy,
} from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { addDays, format, parseISO } from "date-fns";
import { Subscription, delay, finalize, map } from "rxjs";
import {
  DailyRuns,
  HourlyRuns,
  isHourly,
  ProjectStats,
  spanOf,
  STATS_PERIODS,
  StatsPeriod,
} from "src/models/project-stats";
import { Project } from "src/models/project";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { toInstance } from "src/utils/models";

const DAY_FORMAT = "yyyy-MM-dd";
const HOUR_MS = 3_600_000;

// the button and the "last …" caption of each period
export const PERIOD_LABELS: Record<
  StatsPeriod,
  { label: string; caption: string }
> = {
  "24h": {
    label: $localize`:@@label.hours_24:24 hours`,
    caption: $localize`:@@label.last_hours_24:last 24 hours`,
  },
  "3d": {
    label: $localize`:@@label.days_3:3 days`,
    caption: $localize`:@@label.last_days_3:last 3 days`,
  },
  "7d": {
    label: $localize`:@@label.days_7:7 days`,
    caption: $localize`:@@label.last_days_7:last 7 days`,
  },
  "30d": {
    label: $localize`:@@label.days_30:30 days`,
    caption: $localize`:@@label.last_days_30:last 30 days`,
  },
  "90d": {
    label: $localize`:@@label.days_90:90 days`,
    caption: $localize`:@@label.last_days_90:last 90 days`,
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
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class ProjectStatsComponent implements OnInit {
  periods = STATS_PERIODS;
  labels = PERIOD_LABELS;

  project!: Project;
  period: StatsPeriod = "30d";
  stats: ProjectStats | null = null;
  bars: RunsBar[] = [];
  hourly = false;
  maxRuns = 0;

  progress = { loading: false };
  error: Error | null = null;

  private loading$?: Subscription;

  constructor(
    private http: HttpService,
    private route: ActivatedRoute,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.route.data.subscribe(({ project }) => {
      this.project = project;
      this.load();
    });
  }

  select(period: StatsPeriod) {
    if (period !== this.period) {
      this.period = period;
      this.load();
    }
  }

  load() {
    this.loading$?.unsubscribe();
    this.progress.loading = true;
    this.error = null;
    this.cd.detectChanges();

    this.loading$ = this.http
      .get(`projects/${this.project._id}/stats`, { period: this.period })
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.loading = false;
          this.cd.detectChanges();
        }),
        map((json) => toInstance(json as object, ProjectStats)),
      )
      .subscribe({
        next: (stats) => {
          this.stats = stats;
          this.hourly = isHourly(stats.period);
          this.bars = toBars(stats);
          this.maxRuns = Math.max(0, ...this.bars.map((b) => b.runs.runs));
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }

  // share of the chart height, in percents
  height(runs: number): number {
    return this.maxRuns > 0 ? (runs * 100) / this.maxRuns : 0;
  }

  // an arrow function: the calls component calls it for the Project's nodes
  nodeTitle = (id: string): string =>
    this.project.pipeline.nodes.get(id)?.title ?? id;
}
