import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  OnInit,
  Output,
  ChangeDetectionStrategy,
  input,
} from "@angular/core";
import { FormBuilder } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import { debounceTime } from "rxjs";
import { LaunchRequest } from "src/models/launch-request";
import { PipelineInput } from "src/models/pipeline";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { Primitive } from "src/types/primitive";
import { effectiveValue, writeValue } from "src/utils/launch-values";

@Component({
  selector: "app-edit-pipeline-input",
  templateUrl: "./edit-pipeline-input.component.html",
  styleUrls: ["./edit-pipeline-input.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class EditPipelineInputComponent implements OnInit {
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

  @Output()
  saved = new EventEmitter<LaunchRequest>();

  constructor(
    private projectManager: ProjectManager,
    private fb: FormBuilder,
    private route: ActivatedRoute,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.build();

    this.valueControl.valueChanges
      .pipe(debounceTime(500))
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
