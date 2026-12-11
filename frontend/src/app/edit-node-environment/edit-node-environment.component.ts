import {
  ChangeDetectorRef,
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal,
  computed,
  input,
} from "@angular/core";
import { routeStream } from "src/app/utils/route";
import { RoutedNode } from "src/resolvers/node";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  AbstractControl,
  FormArray,
  FormBuilder,
  FormControl,
  FormGroup,
  ValidationErrors,
  Validators,
  ReactiveFormsModule,
} from "@angular/forms";
import {
  TuiDialogService,
  TuiButton,
  TuiDropdown,
  TuiInput,
} from "@taiga-ui/core";
import escape from "lodash/escape";
import { Node, NodeEnvironment } from "src/models/node";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { confirmDelete } from "src/utils/confirm-delete";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiChevron, TuiSelect } from "@taiga-ui/kit";

/** The value types an environment variable can have (schemas/node.json). */
export const VARIABLE_TYPES = ["string", "number", "boolean"];

type VariableForm = FormGroup<{
  name: FormControl<string>;
  type: FormControl<string>;
  description: FormControl<string>;
}>;

/** Refuses a name that is empty once trimmed. */
function nameGiven({ value }: AbstractControl): ValidationErrors | null {
  return (value ?? "").trim().length > 0 ? null : { required: true };
}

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
  imports: [
    ReactiveFormsModule,
    TuiChevron,
    TuiButton,
    TuiTable,
    TuiDropdown,
    TuiInput,
    TuiSelect,
  ],
})
export class EditNodeEnvironmentComponent implements OnInit {
  private readonly projectManager = inject(ProjectManager);
  private readonly fb = inject(FormBuilder);
  private readonly cd = inject(ChangeDetectorRef);

  // route params and resolved data (#712)
  protected readonly routedProject = input.required<Project>({
    alias: "project",
  });
  protected readonly routedNode = input.required<RoutedNode>({ alias: "node" });
  /** The routed data as a stream, like `ActivatedRoute.data`. */
  private readonly routeData = routeStream(
    computed(() => ({
      project: this.routedProject(),
      node: this.routedNode(),
    })),
  );

  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);

  /** Rows built from the node's saved variables; new rows go without asking. */
  private saved = new WeakSet<VariableForm>();

  readonly types = signal(VARIABLE_TYPES);

  project!: Project;
  id!: string;
  node!: Node;

  variables = this.fb.array<VariableForm>([], uniqueNames);
  form = this.fb.group({ variables: this.variables });

  ngOnInit() {
    this.routeData
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ project, node: { id, node } }) => {
        [this.project, this.id, this.node] = [project, id, node];
        this.build();
        // the form is rebuilt outside a template event, and reactive forms
        // don't notify OnPush (Signal Forms: #688)
        this.cd.markForCheck();
      });
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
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
    const row = this.variables.at(index);
    if (!this.saved.has(row)) {
      this.variables.removeAt(index);
      return;
    }
    const name = row.controls.name.value.trim();
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_remove:Remove?`,
      $localize`:@@message.confirm_remove_node_variable:Remove variable «${escape(name)}:name:»? The node will no longer receive it.`,
      $localize`:@@action.remove:Remove`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        const at = this.variables.controls.indexOf(row);
        if (at >= 0) {
          this.variables.removeAt(at);
        }
        // the dialog closes outside a template event, and reactive forms
        // don't notify OnPush (Signal Forms: #688)
        this.cd.markForCheck();
      });
  }

  private row(
    name = "",
    { type, description }: Partial<NodeEnvironment> = {},
  ): VariableForm {
    return this.fb.nonNullable.group({
      name: [name, nameGiven],
      type: [type || "string", Validators.required],
      description: [description ?? ""],
    });
  }

  private build() {
    // keep a type the schema doesn't know (old nodes) selectable
    const known = new Set(VARIABLE_TYPES);
    this.types.set(
      [
        ...VARIABLE_TYPES,
        ...[...(this.node.environment?.values() ?? [])]
          .map(({ type }) => type)
          .filter((type) => !!type && !known.has(type)),
      ].filter((type, i, all) => all.indexOf(type) === i),
    );
    this.variables.clear({ emitEvent: false });
    for (const [name, variable] of this.node.environment ?? new Map()) {
      const row = this.row(name, variable);
      this.saved.add(row);
      this.variables.push(row, { emitEvent: false });
    }
    this.variables.updateValueAndValidity({ emitEvent: false });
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
