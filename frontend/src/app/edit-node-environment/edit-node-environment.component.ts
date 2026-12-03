import {
  ChangeDetectorRef,
  Component,
  OnInit,
  ChangeDetectionStrategy,
} from "@angular/core";
import {
  AbstractControl,
  FormArray,
  FormBuilder,
  FormControl,
  FormGroup,
  ValidationErrors,
  Validators,
} from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import { Node, NodeEnvironment } from "src/models/node";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";

/** The value types an environment variable can have (schemas/node.json). */
export const VARIABLE_TYPES = ["string", "number", "boolean"];

type VariableForm = FormGroup<{
  name: FormControl<string>;
  type: FormControl<string>;
  description: FormControl<string>;
}>;

/** Marks every variable whose name another row already uses. */
function uniqueNames(array: AbstractControl): ValidationErrors | null {
  const rows = (array as FormArray).controls;
  const names = rows.map((row) => row.get("name").value?.trim());
  let duplicates = false;
  rows.forEach((row, i) => {
    const name = row.get("name");
    const taken = !!names[i] && names.indexOf(names[i]) !== i;
    const { duplicate: _, ...others } = name.errors ?? {};
    const errors = taken ? { ...others, duplicate: true } : others;
    name.setErrors(Object.keys(errors).length > 0 ? errors : null);
    duplicates ||= taken;
  });
  return duplicates ? { duplicate: true } : null;
}

@Component({
  selector: "app-edit-node-environment",
  templateUrl: "./edit-node-environment.component.html",
  styleUrls: ["./edit-node-environment.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class EditNodeEnvironmentComponent implements OnInit {
  types = VARIABLE_TYPES;

  project!: Project;
  id!: string;
  node!: Node;

  variables = this.fb.array<VariableForm>([], uniqueNames);
  form = this.fb.group({ variables: this.variables });

  constructor(
    private projectManager: ProjectManager,
    private fb: FormBuilder,
    private route: ActivatedRoute,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.route.data.subscribe(({ project, node: { id, node } }) => {
      [this.project, this.id, this.node] = [project, id, node];
      this.build();
    });
    this.form.valueChanges.subscribe(() => {
      if (this.form.valid) {
        this.save();
      }
    });
  }

  /** Whether a touched variable has no name or one another row uses. */
  nameProblem() {
    return this.variables.controls.some(
      ({ controls: { name } }) => name.touched && name.invalid,
    );
  }

  add() {
    this.variables.push(this.row());
  }

  remove(index: number) {
    this.variables.removeAt(index);
  }

  private row(
    name = "",
    { type, description }: Partial<NodeEnvironment> = {},
  ): VariableForm {
    return this.fb.nonNullable.group({
      name: [name, Validators.required],
      type: [type || "string", Validators.required],
      description: [description ?? ""],
    });
  }

  private build() {
    // keep a type the schema doesn't know (old nodes) selectable
    const known = new Set(VARIABLE_TYPES);
    this.types = [
      ...VARIABLE_TYPES,
      ...[...(this.node.environment?.values() ?? [])]
        .map(({ type }) => type)
        .filter((type) => !!type && !known.has(type)),
    ].filter((type, i, all) => all.indexOf(type) === i);
    this.variables.clear({ emitEvent: false });
    for (const [name, variable] of this.node.environment ?? new Map()) {
      this.variables.push(this.row(name, variable), { emitEvent: false });
    }
    this.variables.updateValueAndValidity({ emitEvent: false });
    this.cd.detectChanges();
  }

  private save() {
    const environment = new Map<string, NodeEnvironment>();
    for (const { name, type, description } of this.variables.getRawValue()) {
      environment.set(
        name.trim(),
        new NodeEnvironment({
          type,
          ...(description ? { description } : {}),
        }),
      );
    }
    if (environment.size > 0) {
      this.node.environment = environment;
    } else {
      delete this.node.environment;
    }
    this.projectManager.markDirty();
  }
}
