import { inject } from "@angular/core";
import { CanDeactivateFn, Router } from "@angular/router";
import { TuiDialogService } from "@taiga-ui/core";
import { TUI_CONFIRM, type TuiConfirmData } from "@taiga-ui/kit";
import {
  concatMap,
  defaultIfEmpty,
  defer,
  first,
  map,
  Observable,
  of,
  take,
  tap,
} from "rxjs";
import { ProjectComponent } from "src/app/project/project.component";
import { LoadFailure } from "src/providers/navigation-error";
import { ProjectManager, SaveStatus } from "src/services/project.manager";

/** The router goes to the error page: there is no page to stay on. */
function openingFailure(): boolean {
  const info = inject(Router).currentNavigation()?.extras.info;
  return info instanceof LoadFailure;
}

/**
 * Leaving a Project saves its pending edits first. No component: its page
 * crashed, and only edits that are still pending hold the user back (#1111).
 */
export const saveProjectGuard = ((component) => {
  const projectManager = inject(ProjectManager);
  if (!component && (openingFailure() || !projectManager.pending())) {
    return of(true);
  }
  const dialogs = inject(TuiDialogService);

  const save = defer(() => {
    projectManager.kick();
    return projectManager.statusChanges.pipe(
      first(
        (status): status is SaveStatus =>
          status === "saved" || status === "error",
      ),
    );
  });

  // A save already in flight does not include later edits: save once more.
  // A save that fails asks whether to leave without the edits.
  return save.pipe(
    concatMap((status) => (status === "saved" ? save : of(status))),
    concatMap((status) =>
      status === "saved" ? of(true) : confirmLeave(dialogs),
    ),
    tap((leave) => {
      if (leave) {
        projectManager.project = null;
      }
    }),
  );
}) satisfies CanDeactivateFn<ProjectComponent>;

/** Asks whether to leave without the edits that could not be saved. */
export function confirmLeave(dialogs: TuiDialogService): Observable<boolean> {
  return dialogs
    .open<boolean>(TUI_CONFIRM, {
      label: "Leave without saving?",
      size: "s",
      data: {
        content: "The last changes could not be saved and will be lost.",
        yes: "Leave",
        no: "Stay",
        appearance: ["primary-destructive", "flat-grayscale"],
      } satisfies TuiConfirmData,
    })
    .pipe(take(1), map(Boolean), defaultIfEmpty(false));
}
