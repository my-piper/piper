import { Component, OnInit, inject, input } from "@angular/core";
import { TuiButton, TuiLoader } from "@taiga-ui/core";
import { map } from "rxjs";
import { ErrorGroup } from "src/models/error-groups";
import { Launch, LaunchesFilter } from "src/models/launch";
import { HttpService } from "src/services/http.service";
import { CursorPager } from "src/utils/cursor-pager";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { LaunchErrorRowComponent } from "../launch-error-row/launch-error-row.component";

// the Launches one page asks for; a shorter page is the last
export const GROUP_LAUNCHES_PAGE = 20;

/**
 * The failed Launches of an Error Group, newest first, a page at a time:
 * those of its Project that failed at its node with its signature since the
 * period's start, from the chosen origin.
 */
@Component({
  selector: "app-error-group-launches",
  templateUrl: "./error-group-launches.component.html",
  styleUrls: ["./error-group-launches.component.scss"],
  imports: [LaunchErrorRowComponent, TuiButton, TuiLoader],
})
export class ErrorGroupLaunchesComponent implements OnInit {
  private readonly http = inject(HttpService);

  readonly project = input.required<string>();
  readonly group = input.required<ErrorGroup>();
  /** The period's first instant, ISO 8601, as the groups were counted from. */
  readonly since = input.required<string>();
  /** `any`, `null` or `child`, as GET /api/launches takes `parent`. */
  readonly parent = input.required<string>();

  readonly pager = new CursorPager<Launch>({
    limit: GROUP_LAUNCHES_PAGE,
    fetch: (cursor, limit) => {
      const { node, signature } = this.group();
      const filter = mapTo(
        {
          project: this.project(),
          status: "error",
          parent: this.parent(),
          since: this.since(),
          failedNode: node,
          signature,
          cursor,
          limit,
        },
        LaunchesFilter,
      );
      return this.http
        .get("launches", toPlain(filter) as Record<string, string>)
        .pipe(
          map((arr) => (arr as object[]).map((e) => toInstance(e, Launch))),
        );
    },
  });

  ngOnInit() {
    this.pager.reload();
  }
}
