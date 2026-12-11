import {
  Component,
  computed,
  Inject,
  OnInit,
  DestroyRef,
  inject,
  signal,
  input,
} from "@angular/core";
import { routeStream } from "src/app/utils/route";
import { RoutedNode } from "src/resolvers/node";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import {
  TuiDialogService,
  TuiIcon,
  TuiButton,
  TuiDropdown,
  TuiInput,
  TuiHint,
} from "@taiga-ui/core";
import { merge } from "lodash";
import escape from "lodash/escape";
import { filter, Subscription } from "rxjs";
import { Asset } from "src/models/assets";
import { Node, NodeInput, SCRIPT_NODE_SOURCE } from "src/models/node";
import { Project } from "src/models/project";
import { UserRole } from "src/models/user";
import { ProjectManager } from "src/services/project.manager";
import { Primitive } from "src/types/primitive";
import { UI } from "src/consts/ui";
import { Languages } from "src/enums/languages";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { confirmDelete } from "src/utils/confirm-delete";
import { getLabel } from "src/utils/i18n";
import { LaunchValues } from "src/utils/launch-values";
import { createLogger, LogLevel } from "src/utils/logger";
import { mapTo, toPlain } from "src/utils/models";
import { PipelineEditor } from "src/utils/pipeline-editor";
import { TuiTooltip, TuiSwitch, TuiBadge } from "@taiga-ui/kit";
import { EditInputComponent } from "../edit-input/edit-input.component";
import { HotKeyDirective } from "../../directives/hot-key.directive";
import { SubmitButtonDirective } from "../../directives/submit-button.directive";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { LengthPipe } from "src/pipes/length.pipe";
import { MarkdownPipe } from "src/pipes/markdown";
import { CanPipe } from "src/pipes/can";
import { InputFlowsPipe } from "src/pipes/node";

const DYNAMIC_PLACEHOLDER = "#";

const logger = createLogger("edit_node_inputs", LogLevel.debug);

@Component({
  selector: "app-edit-node-inputs",
  templateUrl: "./edit-node-inputs.component.html",
  styleUrls: ["./edit-node-inputs.component.scss"],
  imports: [
    ReactiveFormsModule,
    TuiIcon,
    TuiTooltip,
    TuiButton,
    TuiSwitch,
    TuiBadge,
    EditInputComponent,
    HotKeyDirective,
    SubmitButtonDirective,
    I18nPipe,
    LengthPipe,
    MarkdownPipe,
    CanPipe,
    InputFlowsPipe,
    TuiDropdown,
    TuiInput,
    TuiHint,
  ],
})
export class EditNodeInputsComponent implements OnInit {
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

  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);

  userRole = UserRole;
  scriptNodeSource = SCRIPT_NODE_SOURCE;
  ui = UI;

  private readonly shown = signal<{
    project: Project;
    id: string;
    node: Node;
  } | null>(null);

  readonly project = computed(() => this.shown()?.project ?? null);
  readonly id = computed(() => this.shown()?.id ?? null);
  /** Counts the edits of the project in place, for the pipes over its models. */
  protected readonly edits = inject(ProjectManager).edits;

  /**
   * The Node, reread after each edit of the project: it is a class-transformer
   * model shared with the canvas, and this tab, the canvas and the other
   * editors change it in place.
   */
  readonly node = computed(
    () => {
      this.projectManager.edits();
      return this.shown()?.node ?? null;
    },
    { equal: () => false },
  );

  subscriptions: { changes?: Subscription } = {};

  startControl = this.fb.control<boolean>(false);
  isolatedControl = this.fb.control<boolean>(false);
  inputsGroup = this.fb.group({});
  form = this.fb.group({
    title: this.fb.control<string>(null, [
      Validators.required,
      Validators.minLength(3),
    ]),
    start: this.startControl,
    isolated: this.isolatedControl,
    inputs: this.inputsGroup,
  });

  constructor(
    @Inject(CURRENT_LANGUAGE) private language: Languages,
    private projectManager: ProjectManager,
    private fb: FormBuilder,
    private route: ActivatedRoute,
    private router: Router,
  ) {}

  ngOnInit() {
    logger.debug("Init edit node inputs");

    this.routeData
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ project, node: { id, node } }) => {
        this.shown.set({ project, id, node });
        this.build();
      });

    this.projectManager.updates
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        filter((initiator) => initiator !== this),
      )
      .subscribe(() => {
        this.node().build();
        this.build();
      });
  }

  private build() {
    logger.debug("Build edit node inputs");

    this.subscriptions.changes?.unsubscribe();
    const { pipeline, launchRequest } = this.project();
    const values = new LaunchValues(pipeline, launchRequest);
    const inputs = this.node().inputs;
    // The rows are tracked by input id and kept across builds, and a kept row's
    // directives stay bound to the controls they were created with: so a kept
    // input's control gets the new value instead of being replaced.
    Object.keys(this.inputsGroup.controls)
      .filter((key) => !inputs.has(key))
      .forEach((key) => this.inputsGroup.removeControl(key));
    for (const [k] of inputs) {
      const value = values.nodeInput(this.id(), k);
      const existing = this.inputsGroup.get([k, "value"]);
      if (existing) {
        existing.setValue(value);
        continue;
      }

      const inputGroup = this.fb.group({});
      inputGroup.addControl("value", this.fb.control<Primitive>(value));
      this.inputsGroup.addControl(k, inputGroup);
    }
    this.form.patchValue({
      title: getLabel(this.node().title, this.language),
      start: pipeline.start.nodes.includes(this.id()),
      isolated: !!this.node().isolated,
    });

    this.subscriptions.changes = this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.save());
  }

  put(input: string, asset: Asset) {
    this.inputsGroup.get(input).setValue(asset.url);
  }

  private async save() {
    if (!this.form.valid) {
      return;
    }

    const { pipeline, launchRequest } = this.project();

    const { title, start, isolated } = this.form.getRawValue();
    if (title !== getLabel(this.node().title, this.language)) {
      this.node().title = title;
    }
    // a Node that isn't isolated carries no mark at all
    this.node().isolated = isolated || undefined;

    const index = pipeline.start.nodes.indexOf(this.id());
    if (start) {
      if (index === -1) {
        pipeline.start.nodes.push(this.id());
      }
    } else {
      if (index !== -1) {
        pipeline.start.nodes.splice(index, 1);
      }
    }

    const inputs = new Map<string, Primitive | null>();
    for (const [k] of this.node().inputs) {
      const inputGroup = this.inputsGroup.get(k);
      if (!inputGroup) {
        console.error(`Group for input [${k}] not found`);
        continue;
      }
      inputs.set(k, inputGroup.get("value").value as Primitive | null);
    }
    new LaunchValues(pipeline, launchRequest).setNodeInputs(this.id(), inputs);

    this.projectManager.markDirty(this);
  }

  addDynamic(input: NodeInput) {
    const plain = toPlain(input);
    const cloned = mapTo(plain, NodeInput);

    const {
      dynamic: { id, title },
    } = cloned;

    const index =
      [...this.node().inputs.values()].reduce((max, i) => {
        if (i.cloned && i.dynamic?.group !== input.dynamic.group) {
          return max;
        }

        const index = i.dynamic?.index || 0;
        return index > max ? index : max;
      }, 0) + 1;

    merge(cloned, {
      title: title.replaceAll(DYNAMIC_PLACEHOLDER, index.toString()),
      order: index,
      cloned: true,
      dynamic: {
        index,
      },
    });

    this.node().inputs.set(
      id.replaceAll(DYNAMIC_PLACEHOLDER, index.toString()),
      cloned,
    );

    this.node().build();
    this.build();

    this.projectManager.markDirty(this);
  }

  confirmRemoveInput(id: string, input: NodeInput) {
    const title = escape(getLabel(input.title, this.language) || id);
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_delete:Delete?`,
      $localize`:@@message.confirm_delete_node_input:Delete input «${title}:title:»?`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.removeInput(id));
  }

  private removeInput(input: string) {
    this.node().inputs.delete(input);

    this.node().build();
    this.build();

    this.projectManager.markDirty(this);
  }

  markFeatured(input: NodeInput) {
    input.featured = true;
    this.projectManager.markDirty();
  }

  markUnFeatured(input: string) {
    const { pipeline, launchRequest } = this.project();
    new PipelineEditor(pipeline, launchRequest).hideInput({
      node: this.id(),
      input,
    });
    this.projectManager.markDirty(this);
  }

  edit() {
    this.router.navigate(
      [{ outlets: { primary: ["nodes", this.id(), "edit", "script"] } }],
      { relativeTo: this.route.parent },
    );
  }

  close() {
    this.router.navigate([{ outlets: { right: null } }], {
      relativeTo: this.route.parent,
    });
  }

  reset() {
    const { pipeline, launchRequest } = this.project();
    new LaunchValues(pipeline, launchRequest).resetNodeInputs(this.id());

    this.node().build();
    this.build();

    this.projectManager.markDirty(this);
  }

  reorder() {
    let i = 1;
    for (const { group } of this.node().render.inputs) {
      group.order = i++;
      let j = 1;
      for (const { input } of group.inputs) {
        input.order = j++;
      }
    }

    this.node().build();
    this.build();

    this.projectManager.markDirty(this);
  }
}
