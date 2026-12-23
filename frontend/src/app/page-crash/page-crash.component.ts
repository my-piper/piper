import { Component, DestroyRef, inject, input } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router, RouterLink } from "@angular/router";
import { TuiButton, TuiDialogService } from "@taiga-ui/core";
import { TuiBlockStatus } from "@taiga-ui/layout";
import { filter, of, switchMap } from "rxjs";
import { confirmLeave } from "src/guards/save-project.guard";
import { ProjectManager } from "src/services/project.manager";

/**
 * Shown instead of a page, or the content of a routed dialog, that threw while
 * it was created or rendered (#1111): the `@error` block of the `@boundary`
 * around a router outlet, and what LoadFailedComponent shows for a crash the
 * router reports itself (#1106).
 */
@Component({
  selector: "app-page-crash",
  templateUrl: "./page-crash.component.html",
  styleUrls: ["./page-crash.component.scss"],
  imports: [RouterLink, TuiBlockStatus, TuiButton],
})
export class PageCrashComponent {
  /** What crashed: a dialog is closed, a page is left for another one. */
  readonly kind = input<"page" | "dialog">("page");
  /** The boundary's `$reset`: its outlet then shows the current route again. */
  readonly reset = input<() => void>();

  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly projects = inject(ProjectManager);

  constructor() {
    // with the page gone, neither the leave guard nor the browser's prompt
    // protects the open Project's edits until the autosave runs
    this.savePending().subscribe();
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.reset()?.());
  }

  retry() {
    // again: an edit may have arrived since, or the first save failed
    this.savePending()
      .pipe(
        switchMap((saved) => (saved ? of(true) : confirmLeave(this.dialogs))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((leave) => {
        if (leave) {
          this.reload();
        }
      });
  }

  /** The browser still has the URL that crashed. */
  protected reload() {
    window.location.reload();
  }

  /** Saves the edits now; whether all of them are stored. */
  private savePending() {
    return this.projects.pending() ? this.projects.flush() : of(true);
  }
}
