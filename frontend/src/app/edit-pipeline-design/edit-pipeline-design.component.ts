import {
  Component,
  DestroyRef,
  OnInit,
  inject,
  input,
  effect,
  untracked,
} from "@angular/core";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import { Project, accessOf } from "src/models/project";
import SCHEMAS from "src/schemas/compiled.json";
import { ProjectManager } from "src/services/project.manager";
import { TuiNumberFormat, TuiDropdown, TuiInput } from "@taiga-ui/core";
import { TuiTextarea, TuiInputChip, TuiInputNumber } from "@taiga-ui/kit";
import { MaskitoDirective } from "@maskito/angular";

/**
 * The Project's Design tab: the Pipeline's name, description, tags and
 * version. A valid edit goes straight into the Project (the name is also its
 * title) and is persisted by the project autosave.
 */
@Component({
  selector: "app-edit-pipeline-design",
  templateUrl: "./edit-pipeline-design.component.html",
  styleUrls: ["./edit-pipeline-design.component.scss"],
  imports: [
    ReactiveFormsModule,
    MaskitoDirective,
    TuiNumberFormat,
    TuiDropdown,
    TuiInput,
    TuiTextarea,
    TuiInputChip,
    TuiInputNumber,
  ],
})
export class EditPipelineDesignComponent implements OnInit {
  private readonly projectManager = inject(ProjectManager);
  private readonly fb = inject(FormBuilder);

  private readonly destroyRef = inject(DestroyRef);

  readonly project = input.required<Project>();

  form = this.fb.group({
    name: this.fb.control<string>(null, [
      Validators.required,
      Validators.pattern(SCHEMAS.pipeline.properties.name.pattern),
    ]),
    description: this.fb.control<string>(null),
    tags: this.fb.control<string[]>([]),
    version: this.fb.control<number>(null, Validators.required),
  });

  /** The last save failed because another project has the pipeline's name. */
  readonly titleTaken = this.projectManager.titleTaken;

  constructor() {
    // the form is not a signal: it takes each routed project
    effect(() => {
      this.project();
      untracked(() => this.build());
    });
  }

  ngOnInit() {
    this.form.valueChanges.subscribe(() => this.save());
  }

  private build() {
    // a viewer of the project's Team reads the design (ADR 0030)
    if (accessOf(this.project()).edit) {
      this.form.enable({ emitEvent: false });
    } else {
      this.form.disable({ emitEvent: false });
    }
    const { name, description, tags, version } = this.project().pipeline;
    this.form.setValue(
      {
        name: name ?? null,
        description: description ?? null,
        tags: tags ?? [],
        version: version ?? null,
      },
      { emitEvent: false },
    );
  }

  private save() {
    if (this.form.invalid) {
      return;
    }

    const { name, description, tags, version } = this.form.getRawValue();
    this.project().title = name;
    Object.assign(this.project().pipeline, {
      name,
      description: description || undefined,
      tags: tags.length > 0 ? tags : undefined,
      version,
    });
    this.projectManager.markDirty();
  }
}
