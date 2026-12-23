import { Component, computed, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import { TuiButton } from "@taiga-ui/core";
import { TuiBlockStatus } from "@taiga-ui/layout";
import {
  MissingPage,
  MissingPageError,
  NotFoundError,
} from "src/models/errors";
import { PageCrashComponent } from "src/app/page-crash/page-crash.component";
import { LoadFailure } from "src/providers/navigation-error";

const PIPELINES = { link: "/projects", label: "All pipelines" };

/**
 * Shown instead of a page that could not be opened (#1095): it is missing, or
 * its load failed and may be tried again.
 */
@Component({
  selector: "app-load-failed",
  templateUrl: "./load-failed.component.html",
  styleUrls: ["./load-failed.component.scss"],
  imports: [RouterLink, TuiBlockStatus, TuiButton, PageCrashComponent],
})
export class LoadFailedComponent {
  /** From the route's resolver. */
  readonly failure = input<LoadFailure | null>(null);

  private readonly error = computed(() => this.failure()?.error);
  /** The backend answers 404 too for what the user may not open. */
  readonly missing = computed(() => this.error() instanceof NotFoundError);
  readonly crashed = computed(() => !!this.failure()?.crashed);
  readonly page = computed((): MissingPage => {
    const error = this.error();
    return error instanceof MissingPageError
      ? error.page
      : {
          title: this.missing()
            ? "Page not found"
            : "This page could not be loaded",
          back: PIPELINES,
        };
  });

  /** The browser still has the URL that failed. */
  retry() {
    window.location.reload();
  }
}
