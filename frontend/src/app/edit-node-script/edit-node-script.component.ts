import {
  Component,
  computed,
  OnInit,
  DestroyRef,
  inject,
  signal,
  input,
} from "@angular/core";
import { routeStream } from "src/app/utils/route";
import { RoutedNode } from "src/resolvers/node";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import assign from "lodash/assign";
import {
  catchError,
  delay,
  EMPTY,
  finalize,
  map,
  of,
  skip,
  switchMap,
  takeUntil,
} from "rxjs";
import { NodeExecution } from "src/enums/node-execution";
import { AppError } from "src/models/errors";
import { Node, SCRIPT_NODE_SOURCE } from "src/models/node";
import { Project } from "src/models/project";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { UI_DELAY } from "src/consts/ui";
import { toInstance, toPlain } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { TuiSegmented, TuiButtonLoading } from "@taiga-ui/kit";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";
import { TuiButton, TuiDialog, TuiHint } from "@taiga-ui/core";
import { NodeScriptHelpComponent } from "../node-script-help/node-script-help.component";
import { EXECUTION_HINTS } from "src/utils/node-execution";

@Component({
  selector: "app-edit-node-script",
  templateUrl: "./edit-node-script.component.html",
  styleUrls: ["./edit-node-script.component.scss"],
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    TuiSegmented,
    MonacoEditorModule,
    TuiButton,
    TuiButtonLoading,
    TuiDialog,
    TuiHint,
    NodeScriptHelpComponent,
  ],
})
export class EditNodeScriptComponent implements OnInit {
  private readonly projectManager = inject(ProjectManager);
  private readonly http = inject(HttpService);
  private readonly fb = inject(FormBuilder);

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

  nodeExecution = NodeExecution;
  readonly hints = EXECUTION_HINTS;

  readonly helpOpen = signal(false);
  readonly helpOptions = {
    label: $localize`:@@label.script_examples:Script examples`,
    size: "l" as const,
  };

  private destroyRef = inject(DestroyRef);
  private loadedSource = "";
  readonly scriptLoaded = signal(false);
  readonly progress = {
    loading: signal(false),
    saving: signal(false),
    formatting: signal(false),
  };
  /** Whether the script can't be edited, saved or formatted now. */
  readonly locked = computed(
    () =>
      !this.scriptLoaded() ||
      this.progress.saving() ||
      this.progress.formatting(),
  );
  readonly error = signal<AppError | null>(null);

  project!: Project;
  id!: string;
  node!: Node;

  form = this.fb.group({
    execution: this.fb.control<NodeExecution>(NodeExecution.regular),
    script: this.fb.control<string>(null),
  });

  ngOnInit() {
    // not a resource: the source fills the script form, which must be patched
    // and enabled when it arrives
    this.routeData
      .pipe(
        switchMap(({ project, node: { id, node } }) => {
          [this.project, this.id, this.node] = [project, id, node];
          this.scriptLoaded.set(false);
          this.error.set(null);
          this.form.patchValue({ execution: node.execution, script: "" });
          const script = node.script ?? "";
          if (!/^(registry:|https?:\/\/)/.test(script)) {
            return of(script);
          }
          this.progress.loading.set(true);
          this.form.disable();
          return this.http.post("nodes/script-source", { script }).pipe(
            map((response) => (response as { source: string }).source),
            catchError((err) => {
              this.error.set(err);
              return EMPTY;
            }),
            finalize(() => this.progress.loading.set(false)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((source) => {
        this.loadedSource = source;
        this.form.patchValue({ script: source });
        this.form.enable();
        this.scriptLoaded.set(true);
      });
  }

  format() {
    if (this.locked()) return;
    this.progress.formatting.set(true);

    const { script } = this.form.getRawValue();

    this.http
      .post("utils/format-code", script, { responseType: "text" })
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.formatting.set(false)),
        map((script) => script as string),
        takeUntil(this.routeData.pipe(skip(1))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (script) => {
          this.form.patchValue({ script });
          this.projectManager.markDirty();
        },
        error: (err) => this.error.set(err),
      });
  }

  save() {
    if (this.locked()) return;
    this.progress.saving.set(true);

    const { execution, script: source } = this.form.getRawValue();
    const target = this.node;

    // a Script Node is the user's own code: it is stored as typed, so it
    // doesn't go through the editors' prepare-script call
    if (target.source === SCRIPT_NODE_SOURCE) {
      assign(target, { execution, script: source });
      this.loadedSource = source;
      this.progress.saving.set(false);
      this.projectManager.markDirty();
      return;
    }

    const changed = source !== this.loadedSource;
    const script = changed ? source : target.script;
    const base =
      changed && /^(registry:|https?:\/\/)/.test(target.script)
        ? target.script
        : undefined;

    const node = toInstance(
      {
        ...toPlain(this.node),
        script,
      },
      Node,
    );

    this.http
      .post("nodes/prepare-script", { node: toPlain(node), base })
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.saving.set(false)),
        map((result) => result as { script: string }),
        takeUntil(this.routeData.pipe(skip(1))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ script }) => {
          assign(target, { execution, script });
          if (changed && this.node === target) {
            this.loadedSource = script;
            this.form.patchValue({ script });
          }
          this.projectManager.markDirty();
        },
        error: (err) => this.error.set(err),
      });
  }
}
