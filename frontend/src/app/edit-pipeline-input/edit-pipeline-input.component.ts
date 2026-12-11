import {
  Component,
  DestroyRef,
  OnInit,
  inject,
  input,
  output,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { debounceTime } from "rxjs";
import { LaunchRequest } from "src/models/launch-request";
import { PipelineInput } from "src/models/pipeline";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { Primitive } from "src/types/primitive";
import { effectiveValue, writeValue } from "src/utils/launch-values";
import { EditInputComponent } from "../edit-input/edit-input.component";
import { I18nPipe } from "src/pipes/i18n.pipe";

@Component({
  selector: "app-edit-pipeline-input",
  templateUrl: "./edit-pipeline-input.component.html",
  styleUrls: ["./edit-pipeline-input.component.scss"],
  imports: [ReactiveFormsModule, EditInputComponent, I18nPipe],
})
export class EditPipelineInputComponent implements OnInit {
  private readonly projectManager = inject(ProjectManager);
  private readonly fb = inject(FormBuilder);

  private readonly destroyRef = inject(DestroyRef);

  readonly id = input.required<string>();

  readonly input = input.required<PipelineInput>();

  readonly project = input.required<Project>();

  readonly launchRequest = input.required<LaunchRequest>();

  /** A JSON editor's height set on the canvas (#629). */
  readonly height = input<number | null>(null);

  valueControl = this.fb.control<Primitive | null>(null);
  form = this.fb.group({
    value: this.valueControl,
  });

  readonly saved = output<LaunchRequest>();

  ngOnInit() {
    this.build();

    this.valueControl.valueChanges
      .pipe(debounceTime(500), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.save());
  }

  private build() {
    const stored = this.launchRequest().inputs?.get(this.id());
    this.form.patchValue({
      value: effectiveValue(stored, this.input().default),
    });
  }

  private async save() {
    const { value } = this.form.getRawValue();
    const launchRequest = this.launchRequest();
    launchRequest.inputs ??= new Map();
    writeValue(launchRequest.inputs, this.id(), this.input(), value);

    this.projectManager.markDirty();
    this.saved.emit(launchRequest);
  }
}
