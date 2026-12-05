import {
  Component,
  ChangeDetectionStrategy,
  output,
  signal,
} from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { delay, finalize } from "rxjs";
import { AppError } from "src/models/errors";
import { Project } from "src/models/project";
import { PipelineImportService } from "src/services/pipeline-import.service";
import { UI_DELAY } from "src/consts/ui";
import { TuiButton, TuiNotification } from "@taiga-ui/core";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";
import { TuiButtonLoading } from "@taiga-ui/kit";

@Component({
  selector: "app-import-project",
  templateUrl: "./import-project.component.html",
  styleUrls: ["./import-project.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TuiButton,
    ReactiveFormsModule,
    MonacoEditorModule,
    TuiButtonLoading,
    TuiNotification,
  ],
})
export class ImportProjectComponent {
  readonly progress = { importing: signal(false) };
  readonly error = signal<AppError | null>(null);

  form = this.fb.group({
    yaml: this.fb.control<string>(null),
  });

  constructor(
    private fb: FormBuilder,
    private pipelines: PipelineImportService,
    private router: Router,
    private route: ActivatedRoute,
  ) {}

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
