import { Injectable } from "@angular/core";
import { CanDeactivate } from "@angular/router";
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

@Injectable({ providedIn: "root" })
export class SaveProjectGuard implements CanDeactivate<ProjectComponent> {
  constructor(
    private projectManager: ProjectManager,
    private dialogs: TuiDialogService,
  ) {}

  canDeactivate(_component: ProjectComponent): Observable<boolean> {
    const save = defer(() => {
      this.projectManager.kick();
      return this.projectManager.status.pipe(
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
        status === "saved" ? of(true) : this.confirmLeave(),
      ),
      tap((leave) => {
        if (leave) {
          this.projectManager.project = null;
        }
      }),
    );
  }

  private confirmLeave(): Observable<boolean> {
    return this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: $localize`:@@message.leave_without_saving:Leave without saving?`,
        size: "s",
        data: {
          content: $localize`:@@message.unsaved_changes_lost:The last changes could not be saved and will be lost.`,
          yes: $localize`:@@action.leave:Leave`,
          no: $localize`:@@action.stay:Stay`,
          appearance: ["primary-destructive", "flat-grayscale"],
        } satisfies TuiConfirmData,
      })
      .pipe(take(1), map(Boolean), defaultIfEmpty(false));
  }
}
