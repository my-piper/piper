import { Component, inject, output, signal } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { delay, finalize } from "rxjs";
import { AppError } from "src/models/errors";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { TuiButton, TuiNotification } from "@taiga-ui/core";
import { TuiButtonLoading } from "@taiga-ui/kit";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";

@Component({
  selector: "app-import-package",
  templateUrl: "./import-package.component.html",
  styleUrls: ["./import-package.component.scss"],
  imports: [
    TuiButton,
    TuiButtonLoading,
    ReactiveFormsModule,
    MonacoEditorModule,
    TuiNotification,
  ],
})
export class ImportPackageComponent {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly progress = { importing: signal(false), uploading: signal(false) };
  readonly error = signal<AppError | null>(null);

  form = this.fb.group({
    yaml: this.fb.control<string>(null),
  });

  readonly imported = output<void>();

  cancel() {
    this.router.navigate([".."], { relativeTo: this.route });
  }

  upload({ target }: Event) {
    const input = target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      return;
    }

    this.progress.uploading.set(true);

    const data = new FormData();
    data.append("file", file);
    this.http
      .post("node-packages/actions/upload-archive", data)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.uploading.set(false);
          input.value = "";
        }),
      )
      .subscribe({
        next: () => {
          this.router.navigate([".."], { relativeTo: this.route });
          this.imported.emit();
        },
        error: (err) => this.error.set(err),
      });
  }

  import() {
    this.progress.importing.set(true);

    const { yaml } = this.form.getRawValue();
    this.http
      .post("node-packages/actions/import-package", { yaml })
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.importing.set(false)),
      )
      .subscribe({
        next: () => {
          this.router.navigate([".."], { relativeTo: this.route });
          this.imported.emit();
        },
        error: (err) => this.error.set(err),
      });
  }
}
