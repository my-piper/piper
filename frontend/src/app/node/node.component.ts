import {
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { toObservable, toSignal } from "@angular/core/rxjs-interop";
import { map, Observable, of, startWith, switchMap } from "rxjs";
import { Launch } from "src/models/launch";
import {
  Node,
  NodeInput,
  NodeOutput,
  NodeProgress,
  NodeStatus,
} from "src/models/node";
import { Pipeline } from "src/models/pipeline";
import { Project } from "src/models/project";
import { ChildLaunches } from "src/services/child-launches";
import { LaunchFeeds, NodeFeed } from "src/services/launch-feeds";
import { ProjectManager } from "src/services/project.manager";
import { NodeInputs, NodeOutputs } from "src/types/node";
import { Primitive } from "src/types/primitive";
import { createLogger } from "src/utils/logger";
import { UI } from "src/consts/ui";
import { RowsChange, WidthChange } from "src/directives/resize-edge.directive";
import { getLabel } from "src/utils/i18n";
import { deployRef } from "src/utils/deploy-node";
import { NodeExecution } from "src/enums/node-execution";
import { effectiveExecution, executionHint } from "src/utils/node-execution";
import { effectiveValue } from "src/utils/launch-values";
import {
  ChoiceGroup,
  choiceGroups,
  storedChoice,
} from "src/utils/input-choices";
import {
  MULTILINE_ROWS,
  nodeLayout,
  NodeLayout,
  RowsOverride,
  WidgetRow,
} from "src/utils/node-layout";
import { parseNumber, stepNumber } from "src/utils/number-widget";
import {
  TuiIcon,
  TuiButton,
  TuiDialog,
  TuiDataList,
  TuiDropdown,
} from "@taiga-ui/core";
import { RouterLink } from "@angular/router";
import { ReactiveFormsModule } from "@angular/forms";
import { ArtefactsComponent } from "../artefacts/artefacts.component";
import { ImageFallbackDirective } from "../../directives/image-fall-back.directive";
import { ImageSizeDirective } from "../../directives/image-size";
import { InspectDirective } from "../../directives/inspect";
import { ResizeEdgeDirective } from "../../directives/resize-edge.directive";
import { KeyValuePipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { SplitPipe } from "src/pipes/split";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { MarkdownPipe } from "src/pipes/markdown";
import { TruncatedValueComponent } from "../truncated-value/truncated-value.component";

/** The icon of each execution mode a node's title bar marks. */
const EXECUTION_ICONS: Partial<Record<NodeExecution, string>> = {
  [NodeExecution.rapid]: "@tui.zap",
  [NodeExecution.deferred]: "@tui.hourglass",
  [NodeExecution.protracted]: "@tui.timer",
};

/** The launch and node a card watches in the Launch feed. */
type Watched = { launch: string; node: string } | null;

/**
 * A node card on the canvas. The Node is a class-transformer model that the
 * canvas and the node editor change in place, so the card rereads it on each
 * edit of the project (`ProjectManager.edits`).
 */
@Component({
  selector: "app-node",
  host: {
    "[class.disabled]": "disabled()",
    "[class.arrangeable]": "arrangeable()",
    "[class.done]": "status()?.state === 'done'",
    "[class.error]": "status()?.state === 'error'",
    "[style.min-height.px]": "layout().height",
    "[attr.data-color]": "node().arrange?.color ?? null",
    "[attr.data-exec]": "execution()",
    "[class.running]": "status()?.state === 'running'",
    "[class.stopped]": "status()?.state === 'stopped'",
    "[class.resizing]": "resizing() !== null",
    "[style.width.px]": "width()",
    "[class.collapsed]": "collapsed()",
  },
  templateUrl: "./node.component.html",
  styleUrls: ["./node.component.scss"],
  imports: [
    TuiIcon,
    RouterLink,
    ReactiveFormsModule,
    TuiButton,
    TuiDialog,
    ArtefactsComponent,
    ImageFallbackDirective,
    ImageSizeDirective,
    InspectDirective,
    ResizeEdgeDirective,
    KeyValuePipe,
    I18nPipe,
    TruncatedValueComponent,
    SplitPipe,
    ImageProxyPipe,
    MarkdownPipe,
    TuiDataList,
    TuiDropdown,
  ],
})
export class NodeComponent {
  private readonly feeds = inject(LaunchFeeds);
  private readonly childLaunches = inject(ChildLaunches);
  private readonly projectManager = inject(ProjectManager);

  readonly id = input.required<string>();

  private readonly logger = computed(() => createLogger(this.id()));

  /** The output whose "Pick artefact" dialog is open. */
  readonly pickOpen = signal<string | null>(null);
  /** The port menu open on this node: `input:<id>` or `output:<key>`. */
  readonly openMenu = signal<string | null>(null);

  /** Values and wires can't be changed. */
  readonly disabled = input(false);

  /** The card can be resized and collapsed, even one that is `disabled`. */
  readonly arrangeable = input(false);

  readonly project = input.required<Project>();

  protected readonly model = input.required<Node>({ alias: "node" });

  /** The node, reread after each edit of the project: it changes in place. */
  readonly node = computed(
    () => {
      this.projectManager.edits();
      return this.model();
    },
    { equal: () => false },
  );

  /** The pipeline the node is in: where its wired inputs come from. */
  readonly pipeline = input<Pipeline | null>(null);

  readonly rowHeight = UI.node.input.height;

  /** Where the featured inputs sit: socket rows, then widget rows. */
  readonly layout = computed<NodeLayout>(() =>
    nodeLayout(this.node(), this.sizing()),
  );

  /** The launch the card shows the node's state in. */
  readonly launch = input<Launch | null | undefined>(null);

  /** Another launch, or another node, is watched; a new Launch object isn't. */
  private readonly watched = computed<Watched>(
    () => {
      const launch = this.launch()?._id;
      return launch ? { launch, node: this.id() } : null;
    },
    { equal: (a, b) => a?.launch === b?.launch && a?.node === b?.node },
  );

  /** The node's live state in the launch it shows, from the Launch feed. */
  private readonly feed = toSignal(
    toObservable(this.watched).pipe(
      switchMap((watched) => (watched ? this.watch(watched) : of(null))),
    ),
    { initialValue: null },
  );

  /** Whether the node started a Child Launch in the launch it shows. */
  readonly startedChildren = toSignal(
    toObservable(this.watched).pipe(
      switchMap((watched) =>
        watched
          ? this.childLaunches.of(watched.launch).pipe(
              map((nodes) => nodes.has(watched.node)),
              // a launch replacing another (Retry) has none until read
              startWith(false),
            )
          : of(false),
      ),
    ),
    { initialValue: false },
  );

  /**
   * Marks a node the pipeline starts at: `auto` for an Auto start node in
   * the editor, `launch` for a node the shown launch started from (#356).
   */
  readonly startMark = input<"auto" | "launch" | null>(null);

  /** The mode the node's jobs run with: a Deploy node's is always rapid. */
  readonly execution = computed(() => effectiveExecution(this.node()));

  /** The title bar's badge icon; `regular`, the default, has none (#833). */
  readonly executionIcon = computed(
    () => EXECUTION_ICONS[this.execution()] ?? null,
  );

  readonly executionHint = computed(() => executionHint(this.node()));

  readonly startLabel = computed(() =>
    this.startMark() === "launch" ? "Started here" : "Auto start",
  );

  /** The inputs the launch request gives, shown until the launch has its own. */
  readonly requestInputs = input.required<NodeInputs>({ alias: "inputs" });

  /** The outputs to show without a launch, or until the launch has its own. */
  readonly requestOutputs = input.required<NodeOutputs>({ alias: "outputs" });

  readonly inputs = computed<NodeInputs>(() => {
    if (this.inputsTruncated() !== null) {
      // never the request's or the defaults, as if the run had used them
      return {};
    }
    const inputs = this.feed()?.inputs();
    return inputs !== undefined ? inputs : this.requestInputs();
  });

  readonly outputs = computed<NodeOutputs | null>(() => {
    const outputs = this.feed()?.outputs();
    return outputs !== undefined ? outputs : this.requestOutputs();
  });

  /** The size of inputs too large for the archive to keep, else null. */
  readonly inputsTruncated = computed(
    () => this.feed()?.inputsTruncated() ?? null,
  );

  /** The size of outputs too large for the archive to keep, else null. */
  readonly outputsTruncated = computed(
    () => this.feed()?.outputsTruncated() ?? null,
  );

  /** Whether the card shows any output's value (its featured outputs). */
  readonly hasFeaturedOutput = computed(() =>
    [...this.node().outputs.values()].some((o) => o.featured),
  );

  readonly status = computed<NodeStatus | null>(
    () => this.feed()?.status() ?? null,
  );

  readonly progress = computed<NodeProgress | null>(
    () => this.feed()?.progress() ?? null,
  );

  readonly takeOutInput = output<{
    node: {
      id: string;
      node: Node;
    };
    input: {
      id: string;
      input: NodeInput;
    };
  }>();

  readonly takeOutOutput = output<{
    node: {
      id: string;
      node: Node;
    };
    output: {
      id: string;
      output: NodeOutput;
    };
  }>();

  /** Array ports (`image[]`, …) draw a hollow socket. */
  isArray(type: string | undefined) {
    return !!type?.endsWith("[]");
  }

  /** Retry is offered on a failed node only where it can be run again. */
  readonly retryable = input(false);

  readonly retry = output<void>();

  /**
   * Widths while the grip is dragged (#321, #855): `done` on release, when
   * the canvas saves. A double-click on the grip sends the default width.
   */
  readonly widthChange = output<WidthChange>();

  /** The width shown beside the grip while it is dragged. */
  readonly resizing = signal<number | null>(null);

  /** The width being dragged, else the stored one. */
  readonly width = computed(
    () => this.resizing() ?? (this.node().arrange?.w || UI.node.width),
  );

  /** Follows the grip's drag (ResizeEdgeDirective). */
  onResize({ width, done }: WidthChange) {
    this.resizing.set(done ? null : width);
    this.widthChange.emit({ width, done });
  }

  resetWidth() {
    this.widthChange.emit({ width: UI.node.width, done: true });
  }

  /**
   * Rows of a multi-line widget while its grip is dragged (#670): `done` on
   * release, when the canvas saves. A double-click on the grip sends the
   * default rows.
   */
  readonly rowsChange = output<{ input: string } & RowsChange>();

  /** The widget rows being dragged: the layout and the tip follow them. */
  readonly sizing = signal<RowsOverride | null>(null);

  /** Follows a multi-line widget grip's drag (ResizeEdgeDirective). */
  onRows(input: string, { rows, done }: RowsChange) {
    this.sizing.set(done ? null : { input, rows });
    this.rowsChange.emit({ input, rows, done });
  }

  resetRows(input: string) {
    this.rowsChange.emit({ input, rows: MULTILINE_ROWS.min, done: true });
  }

  /** Asks to collapse (true) or expand (false) the node (#320). */
  readonly collapse = output<boolean>();

  /** A wire was dropped on a collapsed node's input socket. */
  readonly collapsedDrop = output<void>();

  readonly collapsed = computed(() => !!this.node().arrange?.collapsed);

  /** The title's hover text; a Deploy node adds its `prefix/slug`. */
  readonly titleHint = computed(() => {
    const ref = deployRef(this.node());
    return ref ? `${getLabel(this.node().title)} · ${ref}` : null;
  });

  /** How many inputs show on the node (sockets and widgets). */
  readonly featuredCount = computed(
    () => [...this.node().inputs.values()].filter((i) => i.featured).length,
  );

  /** A collapsed node's output socket starts a wire from its first output. */
  readonly firstOutput = computed<string | null>(
    () => [...this.node().outputs.keys()].sort()[0] ?? null,
  );

  /** A widget changed an input's value; `null` clears it to the default. */
  readonly inputChange = output<{
    input: string;
    value: Primitive | null;
  }>();

  readonly showLog = output<void>();

  readonly input = output<string>();

  readonly output = output<string>();

  readonly done = output<NodeOutputs>();

  readonly setOutput = output<{
    output: string;
    value: Primitive;
  }>();

  /**
   * Reads the node's state in the launch from the Launch feed, until another
   * launch is shown or the card goes; a node that gets done passes on its
   * outputs (`done`).
   */
  private watch({ launch, node }: { launch: string; node: string }) {
    return new Observable<NodeFeed>((subscriber) => {
      this.logger().debug("Watch node", launch);
      const feed = this.feeds.watch(launch, node);
      const done = feed.done.subscribe((outputs) => {
        this.logger().debug("Node done");
        this.done.emit(outputs);
      });
      subscriber.next(feed);
      return () => {
        done.unsubscribe();
        feed.release();
      };
    });
  }

  /** The value a widget shows: the launch request's, else the default. */
  widgetValue({ id, input }: WidgetRow): Primitive | null {
    return effectiveValue(this.inputs()?.[id], input.default) ?? null;
  }

  numberText(row: WidgetRow): string {
    const value = this.widgetValue(row);
    return value === null || value === "" ? "" : String(value);
  }

  stepWidget(row: WidgetRow, direction: 1 | -1) {
    const current = Number(this.widgetValue(row));
    this.inputChange.emit({
      input: row.id,
      value: stepNumber(isNaN(current) ? null : current, direction, row.input),
    });
  }

  /** Typed text; text that is not a number puts the old value back. */
  typeNumber(row: WidgetRow, field: HTMLInputElement) {
    const value = parseNumber(field.value, row.input);
    if (value === undefined) {
      field.value = this.numberText(row);
      return;
    }
    this.inputChange.emit({ input: row.id, value });
  }

  /**
   * Where a wired widget input gets its value: the upstream node's title, or
   * the pipeline input's; null when nothing is wired into it.
   */
  wiredFrom(row: WidgetRow): string | null {
    const flows = this.pipeline()?.flows ?? new Map();
    for (const [, flow] of flows) {
      if (flow.to === this.id() && flow.input === row.id) {
        const from = this.pipeline().nodes.get(flow.from);
        return getLabel(from?.title) || flow.from;
      }
    }
    for (const [key, input] of this.pipeline()?.inputs ?? new Map()) {
      for (const [, flow] of input.flows ?? new Map()) {
        if (flow.to === this.id() && flow.input === row.id) {
          return getLabel(input.title) || key;
        }
      }
    }
    return null;
  }

  textValue(row: WidgetRow): string {
    const value = this.widgetValue(row);
    return value === null ? "" : String(storedChoice(row.input.enum, value));
  }

  /** A required input with nothing to run with. */
  isMissing(row: WidgetRow): boolean {
    return (
      !!row.input.required &&
      this.textValue(row) === "" &&
      this.wiredFrom(row) === null
    );
  }

  /** Text as typed; an emptied field falls back to the default. */
  setText(row: WidgetRow, text: string) {
    this.inputChange.emit({ input: row.id, value: text === "" ? null : text });
  }

  /** The options of a choice, grouped and labelled as in the input form. */
  choices(row: WidgetRow): ChoiceGroup[] {
    return choiceGroups((row.input.enum ?? []).map(String), getLabel);
  }

  /** The choice shown, by its place in the list of `choices`, or -1. */
  choiceIndex(row: WidgetRow): number {
    if (this.widgetValue(row) === null) {
      return -1;
    }
    const shown = this.textValue(row);
    return this.choices(row)
      .flatMap(({ choices }) => choices)
      .findIndex(({ value }) => value === shown);
  }

  /** `index` counts the list's options, the "—" one first when shown. */
  setChoice(row: WidgetRow, index: number) {
    const blank = !row.input.required || this.choiceIndex(row) < 0 ? 1 : 0;
    const choice = this.choices(row).flatMap(({ choices }) => choices)[
      index - blank
    ];
    // a number or boolean option keeps its type
    const typed = row.input.enum?.find(
      (option) =>
        typeof option !== "string" && String(option) === choice?.value,
    );
    this.inputChange.emit({
      input: row.id,
      value: typed ?? choice?.value ?? null,
    });
  }

  toggleWidget(row: WidgetRow) {
    this.inputChange.emit({ input: row.id, value: !this.widgetValue(row) });
  }

  pinFrom(output: string) {
    this.output.emit(output);
  }

  pinTo(input: string) {
    this.input.emit(input);
  }

  emitTakeOutInput(key: string, input: NodeInput) {
    this.openMenu.set(null);
    this.takeOutInput.emit({
      input: { id: key, input },
      node: { id: this.id(), node: this.node() },
    });
  }

  emitTakeOutOutput(key: string, output: NodeOutput) {
    this.openMenu.set(null);
    this.takeOutOutput.emit({
      output: {
        id: key,
        output,
      },
      node: { id: this.id(), node: this.node() },
    });
  }

  pickArtefact(output: string, artefact: string) {
    this.setOutput.emit({ output, value: artefact });
    this.pickOpen.set(null);
  }
}
