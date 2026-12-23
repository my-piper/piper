import { inject } from "@angular/core";
import { CanDeactivateFn } from "@angular/router";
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
import { ProjectManager, SaveStatus } from "src/services/project.manager";

/**
 * Leaving a Project saves its pending edits first. No component: the Project
 * is left already, and the page opened after it crashed (navigation-error.ts).
 */
export const saveProjectGuard = ((component) => {
  if (!component) {
    return of(true);
  }
  const projectManager = inject(ProjectManager);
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

function confirmLeave(dialogs: TuiDialogService): Observable<boolean> {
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
