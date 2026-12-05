import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from "@angular/core";
import { rxResource } from "@angular/core/rxjs-interop";
import { map } from "rxjs";
import { CallStats, ProjectCalls, StatsPeriod } from "src/models/project-stats";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiIcon } from "@taiga-ui/core";
import { DecimalPipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { RunDurationPipe } from "src/pipes/run-duration";

/**
 * One level of a Project's nested calls (GET /api/projects/:_id/stats/calls):
 * at the top the calls of the Project's own nodes; below a call, the slowest
 * nodes of the called pipeline and its own calls. A call expands into the
 * next level, loaded when opened.
 */
@Component({
  selector: "app-project-calls",
  templateUrl: "./project-calls.component.html",
  styleUrls: ["./project-calls.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TuiIcon, DecimalPipe, I18nPipe, RunDurationPipe, TuiTable],
})
export class ProjectCallsComponent {
  private readonly http = inject(HttpService);

  readonly project = input.required<string>();
  readonly period = input.required<StatsPeriod>();
  // "<project>:<node>" hops from one of the Project's nodes; empty at the top
  readonly path = input<string[]>([]);
  // titles of the Project's own nodes, for the top level
  readonly nodeTitle = input<(node: string) => string>((node) => node);

  readonly nested = computed(() => this.path().length > 0);

  private readonly calls = rxResource({
    params: () => ({
      project: this.project(),
      period: this.period(),
      path: this.path(),
    }),
    stream: ({ params: { project, period, path } }) =>
      this.http
        .get(`projects/${project}/stats/calls`, {
          period,
          ...(path.length > 0 && { path }),
        })
        .pipe(map((json) => toInstance(json as object, ProjectCalls))),
  });

  /** The last level loaded: it stays while another period loads or fails. */
  readonly level = linkedSignal<ProjectCalls | undefined, ProjectCalls | null>({
    source: () => (this.calls.hasValue() ? this.calls.value() : undefined),
    computation: (level, previous) => level ?? previous?.value ?? null,
  });
  readonly loading = this.calls.isLoading;
  readonly error = computed(() => this.calls.error() as Error | undefined);

  readonly expanded = signal(new Set<string>());

  // the same array for a call on every check, or the level below reloads;
  // kept per level, so it starts over when the level's own path changes
  private readonly paths = computed(() => {
    this.path();
    return new Map<string, string[]>();
  });

  toggle(call: CallStats) {
    if (call.locked) {
      return;
    }
    this.expanded.update((expanded) => {
      const next = new Set(expanded);
      if (!next.delete(call.hop)) {
        next.add(call.hop);
      }
      return next;
    });
  }

  title(node: string): string {
    return this.nested() ? node : this.nodeTitle()(node);
  }

  pathOf(call: CallStats): string[] {
    const paths = this.paths();
    let path = paths.get(call.hop);
    if (!path) {
      path = [...this.path(), call.hop];
      paths.set(call.hop, path);
    }
    return path;
  }
}
