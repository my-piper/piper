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
import { RouterLink } from "@angular/router";
import {
  TuiDialogService,
  TuiNumberFormat,
  TuiLink,
  TuiButton,
  TuiDropdown,
  TuiInput,
} from "@taiga-ui/core";
import { plainToInstance } from "class-transformer";
import escape from "lodash/escape";
import { Node } from "src/models/node";
import { Project } from "src/models/project";
import SCHEMAS from "src/schemas/compiled.json";
import { ProjectManager } from "src/services/project.manager";
import { assign } from "src/utils/assign";
import { confirmDelete } from "src/utils/confirm-delete";
import { toPlain } from "src/utils/models";
import { MaskitoDirective } from "@maskito/angular";
import {
  TuiChevron,
  TuiSwitch,
  TuiInputNumber,
  TuiTextarea,
  TuiInputChip,
  TuiSelect,
} from "@taiga-ui/kit";
import { NgTemplateOutlet } from "@angular/common";
import { TuiTable } from "@taiga-ui/addon-table";

/** The socket types an input or output can have (schemas/node.json). */
export const SOCKET_TYPES: string[] =
  SCHEMAS.node.properties.inputs.additionalProperties.properties.type.enum;

/** A key the node's script reads as `inputs.<key>` or returns as an output. */
const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type SocketKind = "inputs" | "outputs";

type SocketForm = FormGroup<{
  /** The key the socket had when the tab opened; empty for a new one. */
  original: FormControl<string>;
  key: FormControl<string>;
  type: FormControl<string>;
  title: FormControl<string>;
  required: FormControl<boolean>;
  featured: FormControl<boolean>;
}>;

/** Refuses a value that is empty once trimmed. */
function given({ value }: AbstractControl): ValidationErrors | null {
  return (value ?? "").trim().length > 0 ? null : { required: true };
}

/** Marks every socket whose key another row of the same list uses. */
function uniqueKeys(array: AbstractControl): ValidationErrors | null {
  const rows = (array as FormArray<SocketForm>).controls;
  const keys = rows.map((row) => row.controls.key.value.trim());
  let duplicates = false;
  rows.forEach((row, i) => {
    const key = row.controls.key;
    const taken = !!keys[i] && keys.indexOf(keys[i]) !== i;
    const { duplicate: _, ...others } = key.errors ?? {};
    const errors = taken ? { ...others, duplicate: true } : others;
    key.setErrors(Object.keys(errors).length > 0 ? errors : null);
    duplicates ||= taken;
  });
  return duplicates ? { duplicate: true } : null;
}

@Component({
  selector: "app-edit-node-design",
  templateUrl: "./edit-node-design.component.html",
  styleUrls: ["./edit-node-design.component.scss"],
  imports: [
    ReactiveFormsModule,
    MaskitoDirective,
    TuiNumberFormat,
    NgTemplateOutlet,
    TuiLink,
    RouterLink,
    TuiChevron,
    TuiSwitch,
    TuiButton,
    TuiDropdown,
    TuiInput,
    TuiInputNumber,
    TuiTextarea,
    TuiInputChip,
    TuiTable,
    TuiSelect,
  ],
})
export class EditNodeDesignComponent implements OnInit {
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

  readonly types = signal(SOCKET_TYPES);

  project!: Project;
  id!: string;
  node!: Node;

  /** Whether the user reordered a list: its `order` then follows the rows. */
  private reordered: Record<SocketKind, boolean> = {
    inputs: false,
    outputs: false,
  };

  form = this.fb.nonNullable.group({
    _id: [""],
    title: ["", given],
    version: [null as number | null],
    description: [""],
    tags: [[] as string[]],
    icon: [""],
    order: [null as number | null],
    thumbnail: [""],
    inputs: this.fb.array<SocketForm>([], uniqueKeys),
    outputs: this.fb.array<SocketForm>([], uniqueKeys),
  });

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

  sockets(kind: SocketKind) {
    return this.form.controls[kind];
  }

  /** Whether a touched row of the list has no key or title, or a repeated key. */
  problem(kind: SocketKind) {
    return this.sockets(kind).controls.some(
      ({ controls: { key, title } }) =>
        (key.touched && key.invalid) || (title.touched && title.invalid),
    );
  }

  add(kind: SocketKind) {
    this.sockets(kind).push(this.row());
  }

  move(kind: SocketKind, index: number, step: -1 | 1) {
    const array = this.sockets(kind);
    const row = array.at(index);
    this.reordered[kind] = true;
    array.removeAt(index, { emitEvent: false });
    array.insert(index + step, row);
  }

  remove(kind: SocketKind, index: number) {
    const array = this.sockets(kind);
    const row = array.at(index);
    const { original, title } = row.getRawValue();
    if (!original) {
      // a row added in this session was never saved
      array.removeAt(index);
      return;
    }
    const name = escape(title || original);
    const wires = this.wires(kind, original);
    const question =
      kind === "inputs"
        ? $localize`:@@message.confirm_remove_node_input:Remove input «${name}:name:»?`
        : $localize`:@@message.confirm_remove_node_output:Remove output «${name}:name:»?`;
    const consequence =
      wires > 0
        ? " " +
          $localize`:@@message.confirm_remove_socket_wires:Its ${wires}:count: wires are removed too.`
        : "";
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_remove:Remove?`,
      question + consequence,
      $localize`:@@action.remove:Remove`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        const at = array.controls.indexOf(row);
        if (at >= 0) {
          array.removeAt(at);
        }
        // the dialog closes outside a template event, and reactive forms
        // don't notify OnPush (Signal Forms: #688)
        this.cd.markForCheck();
      });
  }

  /**
   * How many flows end at this node's input, or start at its output: between
   * nodes, and from the pipeline's inputs or to its outputs.
   */
  private wires(kind: SocketKind, key: string): number {
    const pipeline = this.project?.pipeline;
    const flows = [
      ...(pipeline?.flows?.values() ?? []),
      ...[...(pipeline?.inputs?.values() ?? [])].flatMap((input) => [
        ...(input.flows?.values() ?? []),
      ]),
      ...[...(pipeline?.outputs?.values() ?? [])].flatMap((output) => [
        ...(output.flows?.values() ?? []),
      ]),
    ] as { from?: string; output?: string; to?: string; input?: string }[];
    return flows.filter((flow) =>
      kind === "inputs"
        ? flow.to === this.id && flow.input === key
        : flow.from === this.id && flow.output === key,
    ).length;
  }

  private row(
    key = "",
    {
      type = "string",
      title = "",
      required = false,
      featured = false,
    }: {
      type?: string;
      title?: string;
      required?: boolean;
      featured?: boolean;
    } = {},
  ): SocketForm {
    return this.fb.nonNullable.group({
      original: [key],
      key: [
        { value: key, disabled: !!key },
        [Validators.required, Validators.pattern(KEY_PATTERN)],
      ],
      type: [type, Validators.required],
      title: [title, given],
      required: [!!required],
      featured: [!!featured],
    });
  }

  private build() {
    const { _id, title, version, description, tags, icon, order, thumbnail } =
      this.node;
    this.form.patchValue(
      {
        _id: _id ?? "",
        title: title ?? "",
        version: version ?? null,
        description: description ?? "",
        tags: tags ?? [],
        icon: icon ?? "",
        order: order ?? null,
        thumbnail: thumbnail ?? "",
      },
      { emitEvent: false },
    );
    // a type the schema doesn't know (old nodes) stays selectable
    const known = [...this.node.inputs.values(), ...this.node.outputs.values()]
      .map(({ type }) => type as string)
      .filter((type) => !!type && !SOCKET_TYPES.includes(type));
    this.types.set([...new Set([...SOCKET_TYPES, ...known])]);

    for (const kind of ["inputs", "outputs"] as SocketKind[]) {
      const array = this.sockets(kind);
      array.clear({ emitEvent: false });
      for (const [key, socket] of this.sorted(kind)) {
        array.push(this.row(key, socket), { emitEvent: false });
      }
      array.updateValueAndValidity({ emitEvent: false });
      this.reordered[kind] = false;
    }
  }

  /** The node's sockets in the order the canvas shows them. */
  private sorted(kind: SocketKind) {
    const sockets = [...(this.node[kind] ?? new Map())] as [
      string,
      { order?: number },
    ][];
    return sockets
      .map((entry, i) => ({ entry, i }))
      .sort(
        (a, b) =>
          (a.entry[1].order ?? Infinity) - (b.entry[1].order ?? Infinity) ||
          a.i - b.i,
      )
      .map(({ entry }) => entry) as [string, Record<string, never>][];
  }

  /**
   * Plain sockets in the rows' order. A row keeps every property this tab
   * doesn't show (enum, default, schema…) from the socket it was built from.
   */
  private socketsPlain(kind: SocketKind) {
    const current = (toPlain(this.node)[kind] ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    const plain: Record<string, Record<string, unknown>> = {};
    this.sockets(kind)
      .getRawValue()
      .forEach(({ original, key, type, title, required, featured }, i) => {
        const base = { ...(current[original] ?? {}) };
        const flag = (name: string, value: boolean) => {
          if (value) {
            base[name] = true;
          } else if (name in base) {
            base[name] = false;
          }
        };
        base["type"] = type;
        base["title"] = title;
        flag("required", required);
        flag("featured", featured);
        if (this.reordered[kind]) {
          base["order"] = i + 1;
        }
        plain[original || key.trim()] = base;
      });
    return plain;
  }

  private save() {
    const { title, version, description, tags, icon, order, thumbnail } =
      this.form.getRawValue();
    const { inputs, outputs } = plainToInstance(Node, {
      inputs: this.socketsPlain("inputs"),
      outputs: this.socketsPlain("outputs"),
    });
    assign(this.node, {
      title,
      version: version ?? undefined,
      description: description || undefined,
      tags: tags.length > 0 ? tags : undefined,
      icon: icon || undefined,
      order: order ?? undefined,
      thumbnail: thumbnail || undefined,
      inputs,
      outputs,
    });
    this.node.build();
    this.projectManager.markDirty();
  }
}
