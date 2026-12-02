import { Injectable } from "@angular/core";
import { CanDeactivate } from "@angular/router";
import { TuiDialogService } from "@taiga-ui/core";
import { TUI_CONFIRM, type TuiConfirmData } from "@taiga-ui/kit";
import { defaultIfEmpty, map, Observable, of, take } from "rxjs";
import { EditPipelineYamlComponent } from "src/app/edit-pipeline-yaml/edit-pipeline-yaml.component";

/**
 * The YAML tab applies its text only on Save: leaving it with text that was
 * never saved asks whether to discard it.
 */
@Injectable({ providedIn: "root" })
export class UnsavedYamlGuard
  implements CanDeactivate<EditPipelineYamlComponent>
{
  constructor(private dialogs: TuiDialogService) {}

  canDeactivate(component: EditPipelineYamlComponent): Observable<boolean> {
    if (!component.unsaved) {
      return of(true);
    }
    return this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: $localize`:@@message.discard_unsaved_yaml:Discard unsaved YAML?`,
        size: "s",
        data: {
          content: $localize`:@@message.unsaved_yaml_lost:The text you typed was not saved and will be lost.`,
          yes: $localize`:@@action.discard:Discard`,
          no: $localize`:@@action.stay:Stay`,
          appearance: ["primary-destructive", "flat-grayscale"],
        } satisfies TuiConfirmData,
      })
      .pipe(take(1), map(Boolean), defaultIfEmpty(false));
  }
}
