import { Component, output, signal, inject } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { delay, finalize } from "rxjs";
import { AppError } from "src/models/errors";
import { Project } from "src/models/project";
import { PipelineImportService } from "src/services/pipeline-import.service";
import { MenuCountsChangedSignal } from "src/models/signals/menu-counts";
import { SignalsService } from "src/services/signals.service";
import { UI_DELAY } from "src/consts/ui";
import { TuiButton, TuiNotification } from "@taiga-ui/core";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";
import { TuiButtonLoading } from "@taiga-ui/kit";

@Component({
  selector: "app-import-project",
  templateUrl: "./import-project.component.html",
  styleUrls: ["./import-project.component.scss"],
  imports: [
    TuiButton,
    ReactiveFormsModule,
    MonacoEditorModule,
    TuiButtonLoading,
    TuiNotification,
  ],
})
export class ImportProjectComponent {
  private readonly fb = inject(FormBuilder);
  private readonly pipelines = inject(PipelineImportService);
  private readonly signals = inject(SignalsService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly progress = { importing: signal(false) };
  readonly error = signal<AppError | null>(null);

  form = this.fb.group({
    yaml: this.fb.control<string>(null),
  });

  readonly imported = output<Project>();

  cancel() {
    this.router.navigate([".."], { relativeTo: this.route });
  }

  import() {
    // a failed import saved nothing: start over from the pasted YAML
    this.error.set(null);
    this.progress.importing.set(true);

    const { yaml } = this.form.getRawValue();
    this.pipelines
      .import(yaml)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.importing.set(false)),
      )
      .subscribe({
        next: (project) => {
          this.signals.emit(new MenuCountsChangedSignal());
          this.router.navigate([".."], {
            relativeTo: this.route,
            queryParamsHandling: "preserve",
          });
          this.imported.emit(project);
        },
        error: (err) => this.error.set(err),
      });
  }
}
