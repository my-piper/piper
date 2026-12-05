import {
  ChangeDetectorRef,
  Component,
  OnInit,
  DestroyRef,
  inject,
  signal,
  computed,
  input,
} from "@angular/core";
import { routeStream } from "src/app/utils/route";
import { RoutedNode } from "src/resolvers/node";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import {
  TuiDialogService,
  tuiValidationErrorsProvider,
  TuiNumberFormat,
  TuiButton,
  TuiDropdown,
  TuiInput,
  TuiError,
} from "@taiga-ui/core";
import { delay, finalize } from "rxjs";
import { AppError } from "src/models/errors";
import { Node, NodeCatalog, NodeCategory } from "src/models/node";
import { Project } from "src/models/project";
import SCHEMAS from "src/schemas/compiled.json";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { UI_DELAY } from "src/consts/ui";
import { Languages } from "src/enums/languages";
import { confirmDelete } from "src/utils/confirm-delete";
import { getLabel } from "src/utils/i18n";
import { toInstance, toPlain } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { MaskitoDirective } from "@maskito/angular";
import { TuiButtonLoading, TuiInputNumber } from "@taiga-ui/kit";

const CATALOG = SCHEMAS.node.properties.catalog;
const CATEGORY = CATALOG.properties.category;

@Component({
  selector: "app-edit-node-catalog",
  templateUrl: "./edit-node-catalog.component.html",
  styleUrls: ["./edit-node-catalog.component.scss"],
  providers: [
    tuiValidationErrorsProvider({
      // the schema's ID patterns differ only in the length: 3 or 5 to 40
      pattern: ({ requiredPattern }: { requiredPattern: string }) => {
        const [, min, max] = /\{(\d+),(\d+)\}/.exec(requiredPattern) ?? [];
        return $localize`:@@message.catalog_id_format:Use ${min}:min: to ${max}:max: lowercase letters, digits or underscores.`;
      },
    }),
  ],
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    MaskitoDirective,
    TuiNumberFormat,
    TuiButton,
    TuiButtonLoading,
    TuiDropdown,
    TuiInput,
    TuiError,
    TuiInputNumber,
  ],
})
export class EditNodeCatalogComponent implements OnInit {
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

  readonly publishing = signal(false);
  readonly error = signal<AppError | null>(null);

  project!: Project;
  id!: string;
  node!: Node;

  /** Whether the node has a catalog config to edit. */
  readonly configured = signal(false);

  form = this.fb.nonNullable.group({
    _id: [
      "",
      [Validators.required, Validators.pattern(CATALOG.properties._id.pattern)],
    ],
    version: [1, Validators.required],
    package: [
      "",
      [
        Validators.required,
        Validators.pattern(CATALOG.properties.package.pattern),
      ],
    ],
    category: this.fb.nonNullable.group({
      _id: [
        "",
        [
          Validators.required,
          Validators.pattern(CATEGORY.properties._id.pattern),
        ],
      ],
      title: ["", Validators.required],
      icon: [""],
      thumbnail: [""],
      order: [null as number | null],
    }),
  });

  constructor(
    private projectManager: ProjectManager,
    private fb: FormBuilder,
    private http: HttpService,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.routeData
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ project, node: { id, node } }) => {
        [this.project, this.id, this.node] = [project, id, node];
        this.build();
        // the form is reset outside a template event, and reactive forms
        // don't notify OnPush (Signal Forms: #688)
        this.cd.markForCheck();
      });
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.configured() && this.form.valid) {
          this.save();
        }
      });
  }

  private build() {
    const { catalog } = this.node;
    this.configured.set(!!catalog);
    this.fill(catalog ?? new NodeCatalog());
  }

  private fill({ _id, version, package: pkg, category }: NodeCatalog) {
    const {
      _id: categoryId,
      title,
      icon,
      thumbnail,
      order,
    } = category ?? ({} as Partial<NodeCategory>);
    this.form.reset(
      {
        _id: _id ?? "",
        version: version ?? 1,
        package: pkg ?? "",
        category: {
          _id: categoryId ?? "",
          title: title ?? "",
          icon: icon ?? "",
          thumbnail: thumbnail ?? "",
          order: order ?? null,
        },
      },
      { emitEvent: false },
    );
  }

  create() {
    this.fill(
      new NodeCatalog({
        _id: getLabel(this.node.title, Languages.en)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, ""),
        version: 1,
        package: "some_package",
      }),
    );
    this.configured.set(true);
    this.form.markAllAsTouched();
  }

  confirmRemove() {
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_remove:Remove?`,
      $localize`:@@message.confirm_remove_node_catalog:Remove this node's catalog entry? It won't be offered in the catalog anymore.`,
      $localize`:@@action.remove:Remove`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.configured.set(false);
        delete this.node.catalog;
        this.projectManager.markDirty();
      });
  }

  private save() {
    const { category, ...catalog } = this.form.getRawValue();
    this.node.catalog = toInstance(
      {
        ...catalog,
        category: Object.fromEntries(
          // the schema has no empty values: leave unset fields out
          Object.entries(category).filter(([, v]) => v !== "" && v !== null),
        ),
      },
      NodeCatalog,
    );
    this.projectManager.markDirty();
  }

  publish() {
    this.save();
    this.publishing.set(true);
    this.http
      .post("nodes", toPlain(this.node))
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.publishing.set(false)),
      )
      .subscribe({
        error: (err) => this.error.set(err),
      });
  }
}
