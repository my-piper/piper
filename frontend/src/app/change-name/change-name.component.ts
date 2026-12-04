import { Component, inject, output, signal } from "@angular/core";
import { form, FormField, FormRoot } from "@angular/forms/signals";
import { TuiButton, TuiError, TuiInput, TuiTextfield } from "@taiga-ui/core";
import { TuiButtonLoading } from "@taiga-ui/kit";
import { delay, firstValueFrom, map } from "rxjs";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { UI_DELAY } from "src/consts/ui";
import { AppError } from "src/models/errors";
import { HttpService } from "src/services/http.service";
import { MeManager } from "src/services/me.service";
import { displayNameRules } from "src/utils/user-name";

/**
 * Changes the signed-in user's display name (`PATCH /api/me`), starting
 * from the current one; the name is trimmed before it is sent.
 *
 * The Signal Forms pilot (#688): the form is a `FieldTree` over a signal,
 * submitted through `[formRoot]`; Taiga's `<tui-error [formField]>` reads the
 * field's errors once it is touched.
 */
@Component({
  selector: "app-change-name",
  templateUrl: "./change-name.component.html",
  styleUrls: ["./change-name.component.scss"],
  imports: [
    FormField,
    FormRoot,
    ...TuiTextfield,
    ...TuiInput,
    ...TuiError,
    TuiButton,
    TuiButtonLoading,
    ErrorDialogComponent,
  ],
})
export class ChangeNameComponent {
  private readonly http = inject(HttpService);
  private readonly me = inject(MeManager);

  readonly error = signal<AppError | null>(null);

  readonly changed = output<void>();

  readonly form = form(
    signal({ name: this.me.current()?.name ?? "" }),
    (path) => displayNameRules(path.name),
    { submission: { action: () => this.save() } },
  );

  private async save(): Promise<null> {
    const name = this.form.name().value().trim();
    try {
      // On a 401 HttpService signs out and completes EMPTY (#476): that is
      // neither a change nor an error, so `firstValueFrom` must not reject.
      const saved = await firstValueFrom(
        this.http.patch("me", { name }).pipe(
          delay(UI_DELAY),
          map(() => true),
        ),
        { defaultValue: false },
      );
      if (saved) {
        this.changed.emit();
      }
    } catch (err) {
      this.error.set(err as AppError);
    }
    return null;
  }
}
