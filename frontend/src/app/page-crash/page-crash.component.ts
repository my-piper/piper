import { Component, DestroyRef, inject, input } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router, RouterLink } from "@angular/router";
import { TuiButton, TuiDialogService } from "@taiga-ui/core";
import { TuiBlockStatus } from "@taiga-ui/layout";
import { filter, of, shareReplay, switchMap } from "rxjs";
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
  /** Whether the pending edits are stored. */
  private readonly saved = this.savePending();

  constructor() {
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.reset()?.());
  }

  retry() {
    this.saved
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

  /**
   * Saves the open Project's edits now: with its page gone, neither the leave
   * guard nor the browser's prompt protects them until the autosave runs.
   */
  private savePending() {
    const projects = inject(ProjectManager);
    if (!projects.pending()) {
      return of(true);
    }
    const saved = projects.flush().pipe(shareReplay(1));
    saved.subscribe();
    return saved;
  }
}
