import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  OnChanges,
  OnDestroy,
  input,
} from "@angular/core";
import { Subscription, finalize, map } from "rxjs";
import { CallStats, ProjectCalls, StatsPeriod } from "src/models/project-stats";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";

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
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class ProjectCallsComponent implements OnChanges, OnDestroy {
  readonly project = input.required<string>();
  readonly period = input.required<StatsPeriod>();
  // "<project>:<node>" hops from one of the Project's nodes; empty at the top
  readonly path = input<string[]>([]);
  // titles of the Project's own nodes, for the top level
  readonly nodeTitle = input<(node: string) => string>((node) => node);

  level: ProjectCalls | null = null;
  expanded = new Set<string>();
  loading = false;
  error: Error | null = null;

  private loading$?: Subscription;
  private paths = new Map<string, string[]>();

  constructor(
    private http: HttpService,
    private cd: ChangeDetectorRef,
  ) {}

  get nested(): boolean {
    return this.path().length > 0;
  }

  ngOnChanges() {
    this.paths.clear();
    this.load();
  }

  ngOnDestroy() {
    this.loading$?.unsubscribe();
  }

  load() {
    this.loading$?.unsubscribe();
    this.loading = true;
    this.error = null;

    this.loading$ = this.http
      .get(`projects/${this.project()}/stats/calls`, {
        period: this.period(),
        ...(this.nested && { path: this.path() }),
      })
      .pipe(
        finalize(() => {
          this.loading = false;
          this.cd.detectChanges();
        }),
        map((json) => toInstance(json as object, ProjectCalls)),
      )
      .subscribe({
        next: (level) => {
          this.level = level;
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }

  toggle(call: CallStats) {
    if (call.locked) {
      return;
    }
    if (this.expanded.has(call.hop)) {
      this.expanded.delete(call.hop);
    } else {
      this.expanded.add(call.hop);
    }
  }

  title(node: string): string {
    return this.nested ? node : this.nodeTitle()(node);
  }

  // the same array for a call on every check, or the level below reloads
  pathOf(call: CallStats): string[] {
    let path = this.paths.get(call.hop);
    if (!path) {
      path = [...this.path(), call.hop];
      this.paths.set(call.hop, path);
    }
    return path;
  }
}
