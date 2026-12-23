import { inject } from "@angular/core";
import { CanDeactivateFn } from "@angular/router";
import { TuiDialogService } from "@taiga-ui/core";
import { TUI_CONFIRM, type TuiConfirmData } from "@taiga-ui/kit";
import { defaultIfEmpty, map, of, take } from "rxjs";
import { EditPipelineYamlComponent } from "src/app/edit-pipeline-yaml/edit-pipeline-yaml.component";

/**
 * The YAML tab applies its text only on Save: leaving it with text that was
 * never saved asks whether to discard it. No component: the tab is gone, since
 * the page opened after it crashed (navigation-error.ts), and has asked already.
 */
export const unsavedYamlGuard = ((component) => {
  if (!component?.unsaved) {
    return of(true);
  }
  return inject(TuiDialogService)
    .open<boolean>(TUI_CONFIRM, {
      label: "Discard unsaved YAML?",
      size: "s",
      data: {
        content: "The text you typed was not saved and will be lost.",
        yes: "Discard",
        no: "Stay",
        appearance: ["primary-destructive", "flat-grayscale"],
      } satisfies TuiConfirmData,
    })
    .pipe(take(1), map(Boolean), defaultIfEmpty(false));
}) satisfies CanDeactivateFn<EditPipelineYamlComponent>;
