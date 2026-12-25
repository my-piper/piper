import {
  afterNextRender,
  AfterViewInit,
  Component,
  computed,
  ElementRef,
  Injector,
  Signal,
  TemplateRef,
  inject,
  DestroyRef,
  DOCUMENT,
  signal,
  viewChild,
  input,
} from "@angular/core";
import { routeStream, routeObject, routeFlag } from "src/app/utils/route";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  Location,
  NgTemplateOutlet,
  PercentPipe,
  KeyValuePipe,
} from "@angular/common";
import {
  ActivatedRoute,
  Router,
  RouterOutlet,
  RouterLink,
} from "@angular/router";
import {
  TuiDialogService,
  TuiButton,
  TuiButtonX,
  TuiDialog,
  TuiIcon,
  TuiHint,
  TuiDropdown,
  TuiDataList,
} from "@taiga-ui/core";
import { confirmDelete } from "src/utils/confirm-delete";
import { assign, escape, isEmpty, mapValues, omit, random } from "lodash";
import { stringify } from "qs";
import { delay, filter, finalize, map, Subscription, switchMap } from "rxjs";
import { canvasShortcut, isEditable } from "src/utils/canvas-shortcuts";
import { EditNodeComponent } from "src/app/edit-node/edit-node.component";
import { UI, UI_DELAY } from "src/consts/ui";
import { SelectArea } from "src/directives/canvas-select.directive";
import {
  MAX_SCALE,
  MIN_SCALE,
  ZOOM_STEP,
} from "src/directives/pitch-zoom.directive";
import { Arrange } from "src/models/arrange";
import { Launch } from "src/models/launch";
import { LaunchRun } from "src/models/launch-run";
import {
  interruptCauseText,
  runInterruptCause,
} from "src/utils/interrupt-cause";
import { httpLaunchStatuses, LaunchOutcome } from "src/utils/launch-outcome";
import { LaunchRequest, NodeToLaunch } from "src/models/launch-request";
import {
  Node,
  NodeInput,
  NodeOutput,
  NodeDeploy,
  SCRIPT_NODE_SOURCE,
} from "src/models/node";
import { DeployNode } from "src/models/deploy-node";
import { NotFoundError } from "src/models/errors";
import { Layout, Pipeline, LayoutGroup } from "src/models/pipeline";
import { Project, accessOf } from "src/models/project";
import { UserRole } from "src/models/user";
import { validateNode } from "src/schemas/validators";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { TopbarService } from "src/services/topbar.service";
import { NodeOutputs } from "src/types/node";
import { Box } from "src/types/box";
import { Point } from "src/types/point";
import { Primitive } from "src/types/primitive";
import {
  LaunchState,
  NodeProgress,
  NodeRunState,
  nodeProgress,
  endedState,
} from "src/utils/launch-state";
import { ChildLaunches } from "src/services/child-launches";
import { LaunchEvents } from "src/services/launch-events";
import { LaunchFeed, LaunchFeeds, NodeFeed } from "src/services/launch-feeds";
import {
  deployProblems,
  deploySocketsPath,
  isDeployNode,
  nodeFromDeploy,
  refreshFromDeploy,
} from "src/utils/deploy-node";
import { MINIMAP_KEY } from "src/consts/core";
import {
  frameAround,
  GROUP_COLORS,
  GROUP_MIN,
  GroupColor,
  groupMembers,
} from "src/utils/groups";
import { inputOffset, MULTILINE_ROWS, nodeBox } from "src/utils/node-layout";
import {
  applyScroll,
  boxToCanvas,
  centeredScroll,
  inFrame,
  readViewport,
  roundPoint,
  toCanvas,
  visibleArea,
} from "src/utils/canvas-viewport";
import {
  CanvasClip,
  clipFromText,
  clipToText,
  copyNodes,
} from "src/utils/canvas-clipboard";
import { sid } from "src/utils/string";
import { LaunchValues } from "src/utils/launch-values";
import { httpLaunchReads, launchStart } from "src/utils/launch-start";
import { FlowSource, PipelineEditor } from "src/utils/pipeline-editor";
import {
  httpLaunchRuns,
  httpProjectLaunches,
  LaunchStarter,
  ProjectNotSavedError,
  RunClock,
} from "src/utils/launch-starter";
import { mapTo, toInstance } from "src/utils/models";
import * as YAML from "yaml";
import { EditNodeInputsComponent } from "../edit-node-inputs/edit-node-inputs.component";
import { LaunchLogsComponent } from "../launch-logs/launch-logs.component";
import { SelectNodeComponent } from "../select-node/select-node.component";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { NodeSearchComponent } from "../node-search/node-search.component";
import { TuiButtonLoading } from "@taiga-ui/kit";
import { CanvasMinimapComponent } from "../canvas-minimap/canvas-minimap.component";
import { CanvasPanDirective } from "../../directives/canvas-pan.directive";
import { ScrollInsideDirective } from "../../directives/scroll-inside.directive";
import { LaunchInfoComponent } from "../launch-info/launch-info.component";
import { DropZoneDirective } from "../../directives/drop-zone.directive";
import { PitchZoomDirective } from "../../directives/pitch-zoom.directive";
import { CanvasSelectDirective } from "../../directives/canvas-select.directive";
import { DragMoveDirective } from "../../directives/drag-move.directive";
import { PipelineInputComponent } from "../pipeline-input/pipeline-input.component";
import { PipelineOutputComponent } from "../pipeline-output/pipeline-output.component";
import { NodeComponent } from "../node/node.component";
import { EditFlowTransformerComponent } from "../edit-flow-transformer/edit-flow-transformer.component";
import { IncludesPipe } from "src/pipes/includes.pipe";
import { CenterPipe } from "src/pipes/center";
import { PositionPipe } from "src/pipes/position";
import { CurvePipe } from "src/pipes/curve";
import { OutputOffsetPipe, InputOffsetPipe } from "src/pipes/node";
import { ShiftPipe } from "src/pipes/shift";
import { MapToPlainPipe } from "src/pipes/map-to-plain";
import { IsPipe } from "src/pipes/is";
import { PipelineInputPipe } from "src/pipes/input";
import { PipelineOutputPipe } from "src/pipes/output";
import { CanPipe } from "src/pipes/can";
import { NotPipe } from "src/pipes/not";

/** The start of a wire being drawn: a node output or a pipeline input. */
type WireStart = { type: "node" | "input"; from?: string; output?: string };

/** The start of the wire being drawn, as the pipeline editor names it. */
function flowSource({ type, from, output }: WireStart): FlowSource {
  return type === "node" ? { node: from, output } : { input: from };
}

/** Whether two selections hold the same keys. */
function sameKeys(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  return a.size === b.size && [...a].every((key) => b.has(key));
}

/** `node:<id>` → [`node`, `<id>`]; ids may contain colons. */
function splitKey(key: string): [string, string] {
  const at = key.indexOf(":");
  return [key.slice(0, at), key.slice(at + 1)];
}

/** The minimap shows unless this browser turned it off (#336). */
function readMinimap(): boolean {
  try {
    return localStorage.getItem(MINIMAP_KEY) !== "false";
  } catch {
    return true;
  }
}

function storeMinimap(shown: boolean) {
  try {
    localStorage.setItem(MINIMAP_KEY, String(shown));
  } catch {
    // Storage is a convenience: the minimap still toggles without it.
  }
}

/** Hints and accessible names of the canvas buttons (#401). */
const CANVAS_HINTS = {
  launch: "Launch (Ctrl/⌘ + Enter)",
  stopLaunch: "Stop the launch",
  zoomOut: "Zoom out (Ctrl/⌘ + minus)",
  zoomIn: "Zoom in (Ctrl/⌘ + plus)",
  resetZoom: "Reset zoom (Ctrl/⌘ + 0)",
  fit: "Fit to screen (Shift + 1)",
  showMinimap: "Show minimap",
  hideMinimap: "Hide minimap",
  shortcuts: "Keyboard shortcuts (?)",
  addNode: "Add node",
  group: "Group the selected nodes (Ctrl/⌘ + G)",
  showLogs: "Show launch logs",
  hideLogs: "Hide launch logs",
  runNode: "Run this node",
  stopNode: "Stop this run",
  nodeApp: "Open node app",
  nodeColour: "Node colour",
  groupColour: "Group colour",
  editNode: "Edit node",
  refresh: "Refresh from deploy",
  deleteNode: "Delete node",
  deleteFlow: "Delete flow",
  deleteInput: "Delete pipeline input",
  requiredInput: "Required: callers of the Deploy must send this input.",
  makeOptional:
    "Required: callers of the Deploy must send this input. Click to make it optional.",
  makeRequired: "Optional. Click to make it required.",
  deleteOutput: "Delete pipeline output",
  launchThumbnail: "Launch thumbnail: shown first on the launch card.",
  useAsThumbnail: "Use as launch thumbnail",
  stopAsThumbnail: "Stop using as launch thumbnail",
  groupMenu: "Group actions",
};

/** The named outlets the canvas shows as drawers. */
type Drawer = "left" | "right";

/** What the canvas shows, from its route. */
type Shown = {
  project: Project;
  pipeline: Pipeline;
  launchRequest: LaunchRequest;
};

/**
 * The open node search: where its node goes on the canvas (`x`, `y`), where
 * the popover sits in the viewport, and the wire to connect, if any.
 */
type NodeSearch = {
  x: number;
  y: number;
  left: number;
  top: number;
  flow: WireStart | null;
  accepts: string[] | null;
  added: number;
};

/**
 * The canvas editor. The Project, its Pipeline and Launch Request are
 * class-transformer models that the canvas, its drawers and dialogs change in
 * place, so the canvas rereads them on each edit of the project
 * (`ProjectManager.edits`) and on each move it makes itself (`moves`). Mouse
 * moves over the page are listened to outside the template: they refresh the
 * canvas only while a wire is drawn.
 */
@Component({
  selector: "app-edit-pipeline-visual",
  host: {
    "(document:keydown.escape)": "escape($event)",
    "(document:keydown)": "shortcut($event)",
    "(document:copy)": "copySelection($event)",
    "(document:mouseup)": "stopMove($event)",
    "(click)": "clickOnGrid($event)",
    "(window:resize)": "onResize()",
    "(document:paste)": "pasteFromClipboard($event)",
    "(window:beforeunload)": "onBeforeUnload($event)",
  },
  templateUrl: "./edit-pipeline-visual.component.html",
  styleUrls: ["./edit-pipeline-visual.component.scss"],
  // One Launch feed per launch for the cards and the drawers of this view,
  // and the nodes of each that started Child Launches.
  providers: [LaunchFeeds, ChildLaunches],
  imports: [
    ErrorDialogComponent,
    NodeSearchComponent,
    TuiButton,
    TuiButtonLoading,
    RouterOutlet,
    RouterLink,
    TuiButtonX,
    TuiDialog,
    NgTemplateOutlet,
    CanvasMinimapComponent,
    CanvasPanDirective,
    ScrollInsideDirective,
    LaunchInfoComponent,
    TuiIcon,
    DropZoneDirective,
    PitchZoomDirective,
    CanvasSelectDirective,
    DragMoveDirective,
    PipelineInputComponent,
    PipelineOutputComponent,
    NodeComponent,
    EditFlowTransformerComponent,
    PercentPipe,
    KeyValuePipe,
    IncludesPipe,
    CenterPipe,
    PositionPipe,
    CurvePipe,
    ShiftPipe,
    MapToPlainPipe,
    OutputOffsetPipe,
    InputOffsetPipe,
    IsPipe,
    PipelineInputPipe,
    PipelineOutputPipe,
    CanPipe,
    NotPipe,
    TuiHint,
    TuiDropdown,
    TuiDataList,
  ],
})
export class EditPipelineVisualComponent implements AfterViewInit {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  // route params and resolved data (#712)
  protected readonly routedProject = input<Project | undefined, unknown>(
    undefined,
    {
      alias: "project",
      transform: routeObject<Project>,
    },
  );
  protected readonly routedLaunch = input<Launch | undefined, unknown>(
    undefined,
    {
      alias: "launch",
      transform: routeObject<Launch>,
    },
  );
  /** The node runs resolved from the `launches` matrix param (`routeObject`). */
  protected readonly routedLaunches = input<
    Readonly<Record<string, Launch>> | undefined,
    unknown
  >(undefined, {
    alias: "launches",
    transform: routeObject<Readonly<Record<string, Launch>>>,
  });
  protected readonly routedEditable = input<boolean, unknown>(false, {
    alias: "editable",
    transform: routeFlag,
  });
  protected readonly routedRuns = input<boolean, unknown>(false, {
    alias: "runs",
    transform: routeFlag,
  });
  /** The routed data as a stream, like `ActivatedRoute.data`. */
  private readonly routeData = routeStream(
    computed(() => ({
      project: this.routedProject(),
      launch: this.routedLaunch(),
      launches: this.routedLaunches(),
      editable: this.routedEditable(),
      runs: this.routedRuns(),
    })),
  );

  private readonly destroyRef = inject(DestroyRef);
  private readonly feeds = inject(LaunchFeeds);

  private readonly dialogs = inject(TuiDialogService);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly projectManager = inject(ProjectManager);

  userRole = UserRole;
  hints = CANVAS_HINTS;
  scriptNodeSource = SCRIPT_NODE_SOURCE;
  isDeployNode = isDeployNode;

  /**
   * How each deploy node no longer matches its Deploy, by node key; checked
   * when the pipeline opens. Empty for a node that matches.
   */
  readonly deployProblems = signal<Readonly<Record<string, string[]>>>({});
  ui = UI;
  zoom = { min: MIN_SCALE, max: MAX_SCALE, step: ZOOM_STEP };
  selectNodeComponent = SelectNodeComponent;
  editNodeComponent = EditNodeComponent;
  editNodeInputsComponent = EditNodeInputsComponent;
  launchLogsComponent = LaunchLogsComponent;

  /** The pipeline is being saved and launched (Launch). */
  readonly launching = signal(false);
  /** The shown launch is being stopped. */
  readonly interrupting = signal(false);
  /** Nodes whose own launch is being started or stopped. */
  readonly launchingNodes = signal<Readonly<Record<string, boolean>>>({});
  readonly error = signal<Error | null>(null);

  /** On the launch page: the launch shown. */
  readonly launch = signal<Launch | null>(null);
  /** On the launch page: Stop succeeded, so the button stays hidden. */
  readonly interrupted = signal(false);

  /**
   * On the launch page: the Launch feed of the launch and of all its nodes,
   * whether their cards are rendered or not.
   */
  private readonly launchFeed = signal<LaunchFeed | null>(null);
  private launchNodes: NodeFeed[] = [];
  private launchChanges: Subscription | null = null;
  /** Waits for the shown launch to start while it waits in its scope. */
  private launchStarts: Subscription | null = null;
  /** The shown launch's run time and recorded run. */
  private readonly clock: RunClock;
  private readonly launchEvents = inject(LaunchEvents);
  /** How the shown launch ended, from its status; drives the pill. */
  private readonly outcome: LaunchOutcome;
  /** Saves the project, then starts its launches. */
  private readonly starter: LaunchStarter;

  /**
   * Time since the launch started, while the canvas sees it run; the recorded
   * total when it opens an already finished launch.
   */
  readonly elapsed: Signal<string | null>;

  /** The launch's recorded run, once it finished (for the info card). */
  readonly recordedRun: Signal<LaunchRun | null>;

  /**
   * Why the shown launch was interrupted, from its status once it ended, else
   * from its recorded run; the hint of the Stopped pill.
   */
  readonly interruptCause = computed(() => {
    const ended = this.outcome.ended();
    return ended?.status === "interrupted"
      ? (interruptCauseText(ended.interruptCause) ??
          runInterruptCause(this.recordedRun()))
      : runInterruptCause(this.recordedRun());
  });

  /** Each node's own launch from the editor, by node key. */
  readonly launches = signal<Readonly<Record<string, Launch>>>({});

  readonly modal = signal<EditNodeComponent | SelectNodeComponent | null>(null);

  readonly drawlers = signal<{
    left: SelectNodeComponent | null;
    right: EditNodeComponent | null;
  }>({ left: null, right: null });

  /** The open drawers, the most recently opened last: Esc closes from the end. */
  private drawerOrder: Drawer[] = [];

  /**
   * The canvas edits the pipeline: the project page sets it in route data.
   * Only the owner or an admin reaches that page (`loadProject` on the
   * backend answers 404 to anyone else), so no ownership check is needed.
   */
  readonly editable = signal(false);
  /**
   * Items can be moved, resized and collapsed: in the editor, and on the
   * launch page, which never saves anything (#1085) — there it changes only
   * the shown Launch's copy of the pipeline, until the page is left.
   */
  readonly arrangeable = computed(() => this.editable() || !!this.launch());
  /** Nodes open their runs on click: everywhere but the scheme page. */
  readonly runs = signal(false);

  private readonly shown = signal<Shown | null>(null);

  /** Counts the moves the canvas makes before it saves them (drags). */
  private readonly moves = signal(0);

  /**
   * Counts the changes to the shown models in place: the project's edits and
   * the canvas's own moves. The minimap redraws on each.
   */
  readonly changes = computed(() => this.projectManager.edits() + this.moves());

  readonly project = computed(() => this.shown()?.project ?? null);

  /** The shown Pipeline, reread after each change to it in place. */
  readonly pipeline = computed(
    () => {
      this.changes();
      return this.shown()?.pipeline ?? null;
    },
    { equal: () => false },
  );

  /**
   * The shown Pipeline's Nodes by id, for the wire ends. Read again after
   * each edit, which may add or delete a Node; moves change Nodes in place.
   */
  readonly nodes = computed(() => {
    this.projectManager.edits();
    return new Map(this.shown()?.pipeline?.nodes ?? []);
  });

  /** The shown Launch Request, reread after each change to it in place. */
  readonly launchRequest = computed(
    () => {
      this.changes();
      return this.shown()?.launchRequest ?? null;
    },
    { equal: () => false },
  );

  /** The node whose drawer is open on the right. */
  readonly currentNode = signal<Node | null>(null);

  /** Structural edits of the shown pipeline; each one is saved. */
  private editing!: PipelineEditor;
  private values!: LaunchValues;
  private editingChanges: Subscription | null = null;

  /**
   * Nodes, inputs and outputs picked with the marquee or Shift/Cmd + click,
   * keyed `node:<id>`, `input:<id>` or `output:<id>`; they move together.
   */
  readonly selection = signal<ReadonlySet<string>>(new Set());
  private selectionBase: ReadonlySet<string> = new Set();

  /** The wire being drawn from a port, until it is dropped. */
  readonly flow = signal<WireStart | null>(null);
  readonly state = computed(() => (this.flow() ? "flow" : "default"));
  /** The free end of the wire being drawn, in canvas px. */
  readonly mouse = signal<Point | null>(null);

  /** The open node search. */
  readonly search = signal<NodeSearch | null>(null);

  readonly drawlerRight = viewChild.required<RouterOutlet>("drawlerRight");

  /** Run state and the Launch action, shown in the app top bar. */
  readonly topbarActions =
    viewChild.required<TemplateRef<unknown>>("topbarActions");
  private readonly topbar = inject(TopbarService);

  readonly nodesRef =
    viewChild.required<ElementRef<HTMLDivElement>>("nodesRef");

  readonly paneRef = viewChild.required<ElementRef<HTMLElement>>("paneRef");

  readonly gridRef = viewChild.required<ElementRef<SVGRectElement>>("gridRef");

  constructor() {
    this.starter = new LaunchStarter(
      httpProjectLaunches(this.http),
      this.projectManager,
    );
    this.clock = new RunClock(httpLaunchRuns(this.http));
    this.outcome = new LaunchOutcome(
      httpLaunchStatuses(this.http),
      this.launchEvents,
    );
    // An ended status can change the pill with no node event: the clock
    // reads the recorded run then.
    this.outcome.changes
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.clock.sync(this.launchState()));
    this.elapsed = this.clock.elapsed;
    this.recordedRun = this.clock.recordedRun;

    // Only a wire being drawn follows the pointer: other moves just note
    // where it is, without refreshing the canvas.
    const move = (event: MouseEvent) => this.move(event);
    this.document.addEventListener("mousemove", move);
    this.destroyRef.onDestroy(() => {
      this.document.removeEventListener("mousemove", move);
      this.unfollowLaunch();
      this.clock.stop();
      this.outcome.stop();
      this.editingChanges?.unsubscribe();
    });
  }

  ngOnInit() {
    const actions = this.topbarActions();
    this.topbar.setActions(actions);
    this.destroyRef.onDestroy(() => this.topbar.clearActions(actions));
    this.routeData
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ project, launch, launches, editable, runs }) => {
        const shown: Shown = {
          project: project || launch.project,
          pipeline: project?.pipeline || launch.pipeline,
          launchRequest: project?.launchRequest || launch.launchRequest,
        };
        this.shown.set(shown);
        this.launch.set(launch ?? null);
        this.launches.set(launches || {});
        // a viewer of the project's Team reads it (ADR 0030)
        this.editable.set(!!editable && accessOf(project ?? null).edit);
        this.runs.set(!!runs);
        this.edit(shown.pipeline, shown.launchRequest);
        this.interrupted.set(false);
        this.clock.follow(launch ?? null);
        this.outcome.follow(launch?._id ?? null);
        this.followLaunch(launch ?? null);
        // a Launch none of whose nodes report anything is polled too
        this.outcome.sync(this.launchState());
        if (this.editable()) {
          this.checkDeployNodes();
        }

        if (this.editable() && shown.pipeline.nodes.size <= 0) {
          setTimeout(() => {
            this.router.navigate([{ outlets: { left: ["add-node"] } }], {
              relativeTo: this.route,
            });
          }, 500);
        }
      });

    this.drawlerRight()
      .activateEvents.pipe(
        map(() => this.drawlerRight().activatedRoute),
        filter(({ component }) => component === EditNodeInputsComponent),
        switchMap(({ data }) => data),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ node: { node } }) => this.currentNode.set(node));

    this.drawlerRight()
      .deactivateEvents.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.currentNode.set(null));
  }

  private edit(pipeline: Pipeline, launchRequest: LaunchRequest) {
    this.editingChanges?.unsubscribe();
    this.editing = new PipelineEditor(pipeline, launchRequest);
    this.values = new LaunchValues(pipeline, launchRequest);
    this.editingChanges = this.editing.changed.subscribe(() => {
      this.dropGoneFromSelection();
      this.save();
    });
  }

  /** An edit can take selected Nodes, Inputs and Outputs with it. */
  private dropGoneFromSelection() {
    const { nodes, inputs, outputs } = this.pipeline();
    const kept = [...this.selection()].filter((key) => {
      const [type, id] = splitKey(key);
      return type === "node"
        ? nodes.has(id)
        : type === "input"
          ? !!inputs?.has(id)
          : type === "output"
            ? !!outputs?.has(id)
            : true;
    });
    this.select(new Set(kept));
  }

  /** Sets the selection, unless it holds the same keys already. */
  private select(selection: ReadonlySet<string>) {
    if (!sameKeys(selection, this.selection())) {
      this.selection.set(selection);
    }
  }

  back() {
    this.router.navigate([{ outlets: { primary: [] } }], {
      relativeTo: this.route,
    });
  }

  drawerOpened<D extends Drawer>(
    drawer: D,
    component: ReturnType<EditPipelineVisualComponent["drawlers"]>[D],
  ) {
    this.drawlers.update((drawlers) => ({ ...drawlers, [drawer]: component }));
    this.drawerOrder = [
      ...this.drawerOrder.filter((d) => d !== drawer),
      drawer,
    ];
  }

  drawerClosed(drawer: Drawer) {
    this.drawlers.update((drawlers) => ({ ...drawlers, [drawer]: null }));
    this.drawerOrder = this.drawerOrder.filter((d) => d !== drawer);
  }

  closeDrawer(drawer: Drawer) {
    this.router.navigate([{ outlets: { [drawer]: null } }], {
      relativeTo: this.route,
    });
  }

  /**
   * The nodes the canvas marks as starting the pipeline (#356): on a launch,
   * the nodes it started from (`inclusive` ones, else `start.nodes`);
   * otherwise the Auto start nodes.
   */
  readonly startNodes = computed<string[]>(() => {
    const inclusive = this.launch()?.launchRequest?.inclusive?.nodes ?? [];
    return inclusive.length > 0
      ? inclusive
      : (this.pipeline()?.start?.nodes ?? []);
  });

  /**
   * The launch state for the top bar pill: from its Launch feed, and from its
   * recorded run once it ended.
   */
  readonly launchState = computed<LaunchState | null>(() => {
    const pipeline = this.pipeline();
    const seen =
      this.launchFeed()?.launchState({
        nodes: [...pipeline.nodes.keys()],
        flows: [...(pipeline.flows?.values() ?? [])],
        start: this.startNodes(),
      }) ?? null;
    return endedState(
      seen,
      this.outcome.ended()?.status ?? this.recordedRun()?.status,
    );
  });

  /** Done, failed and running nodes of the launch, for the info card. */
  readonly nodeProgress = computed<NodeProgress>(() =>
    nodeProgress(
      [...this.pipeline().nodes.keys()],
      this.launchFeed()?.states() ?? {},
    ),
  );

  /**
   * A node's run state, for its wires: in the shown launch, else in the
   * node's own run from the editor.
   */
  nodeState(id: string): NodeRunState | null {
    const launch = this.launch() ?? this.launches()[id];
    return launch ? (this.feeds.peek(launch._id)?.states()[id] ?? null) : null;
  }

  /**
   * Stop is offered while the canvas sees the launch run, the same state the
   * pill shows: on a reload of a finished launch no event clears it otherwise.
   */
  /** Whether the user may launch the shown project (ADR 0030). */
  readonly launchable = computed(
    () => accessOf(this.shown()?.project ?? null).launch,
  );

  readonly stoppable = computed(
    () =>
      !!this.launch() &&
      this.launchable() &&
      !this.interrupted() &&
      this.launchState() === "running",
  );

  /** Watches every node of the shown launch; `null` stops. */
  private followLaunch(launch: Launch | null) {
    if (launch && launch._id === this.launchFeed()?.launch) {
      return;
    }
    this.unfollowLaunch();
    if (launch) {
      // before the feed joins the room, so the join reads the start again
      if (!launch.startedAt) {
        this.launchStarts = launchStart(
          launch,
          this.launchEvents,
          httpLaunchReads(this.http),
        ).subscribe((startedAt) => this.started(launch._id, startedAt));
      }
      const feed = this.feeds.open(launch._id);
      this.launchFeed.set(feed);
      // The clock follows the launch state as node states arrive.
      this.launchChanges = feed.changes.subscribe(() => {
        this.clock.sync(this.launchState());
        this.outcome.sync(this.launchState());
      });
      this.launchNodes = [...launch.pipeline.nodes.keys()].map((node) =>
        this.feeds.watch(launch._id, node),
      );
    }
  }

  /**
   * The shown launch left its scope's queue: the clock counts from now on
   * and the info card shows its start (#1036).
   */
  private started(id: string, startedAt: Date) {
    const shown = this.launch();
    if (shown?._id !== id) {
      return;
    }
    const launch = Object.assign(new Launch(), shown, { startedAt });
    this.launch.set(launch);
    this.clock.follow(launch);
  }

  private unfollowLaunch() {
    this.launchChanges?.unsubscribe();
    this.launchChanges = null;
    this.launchStarts?.unsubscribe();
    this.launchStarts = null;
    this.launchNodes.forEach((node) => node.release());
    this.launchNodes = [];
    this.launchFeed()?.release();
    this.launchFeed.set(null);
  }

  showNodeLog(id: string) {
    const launch = this.launches()[id] || this.launch();
    if (!launch) {
      return;
    }
    const right =
      // The launch page's drawers hang off the Launch itself.
      this.launch()
        ? ["nodes", id, "logs"]
        : ["launches", launch._id, "nodes", id, "logs"];
    this.router.navigate([{ outlets: { right, left: null } }], {
      relativeTo: this.route,
    });
  }

  itemMoving(key: string, arrange: Point, { x, y }: Point) {
    if (!this.selection().has(key)) {
      this.select(new Set());
    }
    this.moveSelection(key, arrange, { x, y });
    this.moves.update((count) => count + 1);
  }

  itemMoved(key: string, arrange: Point, { x, y }: Point) {
    this.moveSelection(key, arrange, { x, y });
    this.save();
  }

  /** Moves the dragged item and shifts the other selected items along. */
  private moveSelection(key: string, arrange: Point, { x, y }: Point) {
    const [dx, dy] = [x - arrange.x, y - arrange.y];
    assign(arrange, { x, y });
    for (const other of this.selection()) {
      const position = other !== key ? this.arrangeOf(other) : null;
      if (position) {
        assign(position, { x: position.x + dx, y: position.y + dy });
      }
    }
  }

  /** Canvas position of a selected item by its selection key. */
  private arrangeOf(key: string): Point | undefined {
    const [type, id] = splitKey(key);
    const { nodes, inputs, outputs } = this.pipeline();
    const items = { node: nodes, input: inputs, output: outputs }[type] as
      | Map<string, { arrange: Point }>
      | undefined;
    return items?.get(id)?.arrange;
  }

  startAreaSelection() {
    this.selectionBase = this.selection();
  }

  /** Selects items touched by the marquee on top of those picked before it. */
  selectArea(area: SelectArea) {
    const selection = new Set(this.selectionBase);
    const view = this.canvasView();
    const elements =
      this.paneRef().nativeElement.querySelectorAll<HTMLElement>("[data-pick]");
    for (const element of Array.from(elements)) {
      const box = boxToCanvas(view, element.getBoundingClientRect());
      if (
        box.x < area.x + area.w &&
        box.x + box.w > area.x &&
        box.y < area.y + area.h &&
        box.y + box.h > area.y
      ) {
        selection.add(element.dataset["pick"]);
      }
    }
    this.select(selection);
  }

  toggleSelection(id: string) {
    const selection = new Set(this.selection());
    if (selection.has(id)) {
      selection.delete(id);
    } else {
      selection.add(id);
    }
    this.selection.set(selection);
  }

  /** Shift/Cmd + click on a pipeline input or output toggles it. */
  togglePick(event: MouseEvent, key: string) {
    const target = event.target as HTMLElement;
    if (
      this.arrangeable() &&
      (event.shiftKey || event.metaKey || event.ctrlKey) &&
      !target.closest("a, button, input, textarea, select")
    ) {
      this.toggleSelection(key);
    }
  }

  clearSelection() {
    this.select(new Set());
  }

  /**
   * Esc closes one layer per press (#480). A widget that handled it (Monaco,
   * node search, a rename field) or an open Taiga dialog or dropdown keeps
   * it; otherwise it closes the node-editor overlay, then the most recently
   * opened drawer, and only then clears the selection.
   */
  escape(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      this.document.querySelector("tui-dialog, tui-dropdown")
    ) {
      return;
    }
    if (this.modal()) {
      event.preventDefault();
      this.back();
      return;
    }
    const drawer = this.drawerOrder.at(-1);
    if (drawer) {
      event.preventDefault();
      this.closeDrawer(drawer);
      return;
    }
    this.clearSelection();
  }

  /** The keyboard shortcuts overlay, opened with `?`. */
  readonly shortcutsOpen = signal(false);

  /**
   * Canvas shortcuts (`canvasShortcut`). Only presses on the canvas or the
   * page itself count: fields, drawers and dialogs keep their keys.
   */
  shortcut(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    const onCanvas =
      target === this.document.body ||
      (!!target && this.host.nativeElement.contains(target));
    if (!onCanvas || isEditable(target) || target?.closest("tui-dialog")) {
      return;
    }
    const editing = this.editable();
    switch (canvasShortcut(event)) {
      case "delete":
        if (editing && this.selection().size > 0) {
          event.preventDefault();
          this.confirmRemoveSelection();
        }
        break;
      case "select-all":
        if (this.arrangeable()) {
          event.preventDefault();
          this.selectAll();
        }
        break;
      case "group":
        if (editing) {
          event.preventDefault();
          this.groupSelection();
        }
        break;
      case "duplicate":
        if (editing) {
          event.preventDefault();
          const clip = this.selectedClip();
          if (clip) {
            this.paste(clip, null);
          }
        }
        break;
      case "launch":
        if (
          editing &&
          !this.launching() &&
          isEmpty(this.launches()) &&
          this.pipeline().nodes.size > 0
        ) {
          event.preventDefault();
          this.run();
        }
        break;
      case "help":
        event.preventDefault();
        this.shortcutsOpen.set(true);
        break;
    }
  }

  /** Last pointer position over the page, for pasting at it. */
  private pointer: { clientX: number; clientY: number } | null = null;

  private selectedClip() {
    const ids = [...this.selection()]
      .map(splitKey)
      .filter(([type]) => type === "node")
      .map(([, id]) => id);
    return copyNodes(this.pipeline(), this.launchRequest(), ids);
  }

  /**
   * Ctrl/⌘ + C on the canvas puts the selected nodes on the clipboard, unless
   * a field has focus or the page has selected text to copy.
   */
  copySelection(event: ClipboardEvent) {
    const target = event.target as HTMLElement | null;
    const onCanvas =
      target === this.document.body ||
      (!!target && this.host.nativeElement.contains(target));
    const text = this.document.getSelection()?.toString();
    if (!this.editable() || !onCanvas || isEditable(target) || text) {
      return;
    }
    const clip = this.selectedClip();
    if (clip && event.clipboardData) {
      event.clipboardData.setData("text/plain", clipToText(clip));
      event.preventDefault();
    }
  }

  /** The canvas point under the pointer, or null when it is off the canvas. */
  private pointerPoint() {
    if (!this.pointer) {
      return null;
    }
    const client = { x: this.pointer.clientX, y: this.pointer.clientY };
    const view = this.canvasView();
    return inFrame(view, client) ? roundPoint(toCanvas(view, client)) : null;
  }

  /** Where the canvas is on screen now (#397). */
  private canvasView() {
    return readViewport(
      this.paneRef().nativeElement,
      this.pipeline().layout?.zoom || 1,
    );
  }

  /** The canvas point under a pointer event, in whole px. */
  private eventPoint({ clientX, clientY }: MouseEvent) {
    return roundPoint(toCanvas(this.canvasView(), { x: clientX, y: clientY }));
  }

  /**
   * Adds a copy of `clip` with its top-left node at `at`, or 40px off the
   * originals without a point, and selects the copies.
   */
  paste(clip: CanvasClip, at: Point | null) {
    const ids = this.editing.paste(clip, at);
    this.selection.set(new Set(ids.map((id) => `node:${id}`)));
  }

  selectAll() {
    const { nodes, inputs, outputs } = this.pipeline();
    this.select(
      new Set([
        ...[...nodes.keys()].map((id) => `node:${id}`),
        ...[...(inputs?.keys() ?? [])].map((id) => `input:${id}`),
        ...[...(outputs?.keys() ?? [])].map((id) => `output:${id}`),
      ]),
    );
  }

  /** Deletes the selected nodes, inputs and outputs after one confirmation. */
  confirmRemoveSelection() {
    const keys = [...this.selection()];
    if (keys.length === 1) {
      const [type, id] = splitKey(keys[0]);
      if (type === "node" && this.pipeline().nodes.has(id)) {
        this.confirmRemoveNode(id, this.pipeline().nodes.get(id));
      } else if (type === "input") {
        this.confirmRemoveInput(id);
      } else if (type === "output") {
        this.confirmRemoveOutput(id);
      }
      return;
    }
    const count = keys.length;
    this.confirmRemove(
      `Delete ${count} selected items? Their connections are deleted too.`,
    ).subscribe(() => {
      const { nodes, inputs, outputs } = this.pipeline();
      for (const key of keys) {
        const [type, id] = splitKey(key);
        if (type === "node" && nodes.has(id)) {
          this.removeNode(id);
        } else if (type === "input" && inputs?.has(id)) {
          this.removeInput(id);
        } else if (type === "output" && outputs?.has(id)) {
          this.removeOutput(id);
        }
      }
    });
  }

  /**
   * Saves an edit made in place. Only the editor saves: elsewhere the views
   * are refreshed and nothing is marked as unsaved (#1085).
   */
  private save(initiator: object | null = null) {
    if (this.editable()) {
      this.projectManager.markDirty(initiator);
    } else {
      this.projectManager.refresh();
    }
  }

  /** Saves the scroll position and zoom, in the editor only. */
  private saveLayout() {
    if (this.editable()) {
      this.projectManager.markLayoutDirty();
    }
  }

  run() {
    if (this.pipeline().start.nodes.length === 0) {
      this.dialogs
        .open("Enable Auto start for at least one node before launching.", {
          label: "No start node selected",
          size: "s",
        })
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe();
      return;
    }

    // Opened in the click itself: browsers block tabs opened after a request.
    const tab = window.open("", "_blank");
    if (tab) {
      tab.opener = null;
    }
    let opened = false;

    this.launching.set(true);

    this.starter
      .pipeline(this.project()._id)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.launching.set(false)),
      )
      .subscribe({
        next: (launch) => {
          opened = true;
          this.openLaunch(launch, tab);
        },
        error: (err) => this.showLaunchError(err),
      })
      .add(() => {
        if (!opened) {
          tab?.close();
        }
      });
  }

  /**
   * A failed save is shown by the project (ProjectComponent listens to
   * `ProjectManager.error`), so only launch failures open a dialog here.
   */
  private showLaunchError(err: Error) {
    if (!(err instanceof ProjectNotSavedError)) {
      this.error.set(err);
    }
  }

  /** Shows a started Launch in its tab, or here when the tab was blocked. */
  private openLaunch({ _id }: Launch, tab: Window | null) {
    const commands = ["/launches", _id];
    if (!tab) {
      this.router.navigate(commands);
      return;
    }
    const url = this.router.serializeUrl(this.router.createUrlTree(commands));
    tab.location.href = this.location.prepareExternalUrl(url);
  }

  interrupt() {
    this.interrupting.set(true);

    this.http
      .post(`launches/${this.launch()._id}/interrupt`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.interrupting.set(false)),
      )
      .subscribe({
        next: () => this.interrupted.set(true),
        error: (err) => this.error.set(err),
      });
  }

  /** Marks a node's own launch as being started or stopped. */
  private setNodeLaunching(node: string, launching: boolean) {
    this.launchingNodes.update((nodes) => ({ ...nodes, [node]: launching }));
  }

  runNode(node: string) {
    this.setNodeLaunching(node, true);

    this.starter
      .node(this.project()._id, node)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.setNodeLaunching(node, false)),
      )
      .subscribe({
        next: (launch) => {
          this.launches.update((launches) => ({ ...launches, [node]: launch }));

          this.saveUrlState();
        },
        error: (err) => this.showLaunchError(err),
      });
  }

  /**
   * Interrupts the node's own launch, as the top-bar Stop does for the shown
   * launch, then stops showing it. A launch the backend no longer holds (404)
   * has nothing left to stop, so it is only hidden.
   */
  stopNode(node: string) {
    const launch = this.launches()[node];
    this.setNodeLaunching(node, true);

    this.http
      .post(`launches/${launch._id}/interrupt`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.setNodeLaunching(node, false)),
      )
      .subscribe({
        next: () => this.hideNodeLaunch(node, launch),
        error: (err) => {
          if (err instanceof NotFoundError) {
            this.hideNodeLaunch(node, launch);
          } else {
            this.error.set(err);
          }
        },
      });
  }

  private hideNodeLaunch(node: string, launch: Launch) {
    if (this.launches()[node] !== launch) {
      return;
    }
    this.launches.update((launches) => omit(launches, node));

    this.saveUrlState();
  }

  saveUrlState() {
    const params: { [key: string]: string } = {};
    if (!isEmpty(this.launches())) {
      const launches = mapValues(this.launches(), (l) => l._id);
      const qs = stringify(launches, { delimiter: "," }).replace(/=/g, ":");
      assign(params, { launches: qs });
    }

    this.router.navigate([params], {
      relativeTo: this.route,
    });
  }

  fillNodeOutputs(node: string, outputs: NodeOutputs) {
    console.log("Fill node outputs", node);

    this.values.setNodeOutputs(
      node,
      mapTo({ outputs }, NodeToLaunch).outputs ?? new Map(),
    );

    this.save();

    this.launches.update((launches) => omit(launches, node));

    this.saveUrlState();
  }

  addNode(
    left: number,
    top: number,
    payload: { node: string } | { deploy: NodeDeploy },
    added?: (id: string, node: Node) => void,
  ) {
    if ("node" in payload || "deploy" in payload) {
      this.closeDrawler();

      const node$ =
        "deploy" in payload
          ? this.loadDeploy(payload.deploy).pipe(map(nodeFromDeploy))
          : this.http
              .get(`nodes/${payload.node}`)
              .pipe(map((obj) => toInstance(obj as object, Node)));
      node$.pipe(delay(UI_DELAY)).subscribe({
        next: (node) => {
          const id = this.editing.addNode(node, { at: { x: left, y: top } });
          added?.(id, node);
        },
        error: (err) => this.error.set(err),
      });
    }
  }

  private loadDeploy(ref: NodeDeploy) {
    return this.http
      .get(deploySocketsPath(ref))
      .pipe(map((obj) => toInstance(obj as object, DeployNode)));
  }

  private checkDeployNodes() {
    this.deployProblems.set({});
    for (const [key, node] of this.pipeline().nodes) {
      if (!isDeployNode(node) || !node.deploy) {
        continue;
      }
      this.loadDeploy(node.deploy).subscribe({
        next: (deploy) =>
          this.setDeployProblems(key, deployProblems(node, deploy)),
        error: () => this.setDeployProblems(key, ["the Deploy is not found"]),
      });
    }
  }

  private setDeployProblems(key: string, problems: string[]) {
    this.deployProblems.update((all) => ({ ...all, [key]: problems }));
  }

  /**
   * Re-copies a deploy node's sockets from its Deploy and drops the wires and
   * values of the sockets the Deploy no longer has.
   */
  refreshDeployNode(key: string) {
    const node = this.pipeline().nodes.get(key);
    this.loadDeploy(node.deploy).subscribe({
      next: (deploy) => {
        refreshFromDeploy(node, deploy);
        node.version = (node.version | 0) + 1;
        this.setDeployProblems(key, []);
        this.editing.replaceNode(key, node);
      },
      error: (err) => this.error.set(err),
    });
  }

  startNodeFlow(from: string, output: string) {
    this.flow.set({ type: "node", from, output });
  }

  startInputFlow(input: string) {
    this.flow.set({ type: "input", from: input });
  }

  private move(event: MouseEvent) {
    this.pointer = { clientX: event.clientX, clientY: event.clientY };
    if (this.flow()) {
      this.mouse.set(this.eventPoint(event));
    }
  }

  stopMove(event?: MouseEvent) {
    const flow = this.flow();
    if (flow) {
      // A wire dropped on empty canvas asks which node to add there.
      if (event && this.onEmptyCanvas(event)) {
        this.openNodeSearch(event, flow);
      }
      this.endFlow();
    }
  }

  /** The wire being drawn is dropped or connected. */
  private endFlow() {
    this.flow.set(null);
    this.mouse.set(null);
  }

  /**
   * Whether the pointer is over empty canvas. The pan directive's pointer
   * capture retargets events to the scroller; then the document says what is
   * under the pointer.
   */
  private onEmptyCanvas({ target, clientX, clientY }: MouseEvent) {
    const element = (
      target === this.nodesRef().nativeElement
        ? this.document.elementFromPoint(clientX, clientY)
        : target
    ) as HTMLElement | null;
    return (
      !!element &&
      this.paneRef().nativeElement.contains(element) &&
      !element.closest(".node, .input, .output, .flow, .actions")
    );
  }

  openNodeSearch(event: MouseEvent, flow: WireStart | null = null) {
    if (!flow && !this.onEmptyCanvas(event)) {
      return;
    }
    this.search.set({
      ...this.eventPoint(event),
      left: Math.max(16, Math.min(event.clientX, innerWidth - 416)),
      top: Math.max(16, Math.min(event.clientY, innerHeight - 456)),
      flow: flow ? { ...flow } : null,
      accepts: flow ? this.flowAccepts(flow) : null,
      added: 0,
    });
  }

  closeNodeSearch() {
    this.search.set(null);
  }

  /** Input types the wire being drawn can connect to. */
  private flowAccepts(flow: WireStart) {
    return this.editing.accepts(flowSource(flow));
  }

  /**
   * Adds the node picked in the search at the search point, connected to the
   * dropped wire. A node added with the search kept open steps aside.
   */
  addFromSearch(
    picked: { node: string } | { deploy: NodeDeploy },
    keepOpen: boolean,
  ) {
    const search = this.search();
    const { x, y, flow, accepts, added } = search;
    const step = added * 24;
    this.addNode(x + step, y + step, picked, (id, created) => {
      if (flow && accepts) {
        const input = this.connectAdded(flow, id, created, accepts);
        // The connected socket sits on the drop point.
        created.arrange.y -= input
          ? inputOffset(created, input)
          : UI.node.input.height + UI.node.shift;
      }
    });
    this.search.set(keepOpen ? { ...search, added: added + 1 } : null);
  }

  private connectAdded(
    flow: WireStart,
    id: string,
    node: Node,
    accepts: string[],
  ): string | null {
    const inputs = [...node.inputs.entries()].filter(([, i]) =>
      accepts.includes(i.type),
    );
    const [key] = inputs.find(([, i]) => i.featured) ?? inputs[0] ?? [];
    if (!key) {
      return null;
    }
    this.editing.connect(flowSource(flow), { node: id, input: key });
    return key;
  }

  /** Ends the wire being drawn at a node input, when the types fit. */
  addFlow(to: string, input: string) {
    this.editing.connect(flowSource(this.flow()), { node: to, input });
    this.endFlow();
  }

  editNode(node: string) {
    this.router.navigate(
      [{ outlets: { primary: ["nodes", node, "edit", "script"] } }],
      { relativeTo: this.route },
    );
  }

  confirmRemoveNode(id: string, node: Node) {
    this.confirmRemove(
      `Delete node «${escape(node.title)}»? Its connections are deleted too.`,
    ).subscribe(() => this.removeNode(id));
  }

  confirmRemoveInput(input: string) {
    this.confirmRemove(
      `Delete pipeline input «${escape(input)}»? Its connections are deleted too.`,
    ).subscribe(() => this.removeInput(input));
  }

  confirmRemoveOutput(output: string) {
    this.confirmRemove(
      `Delete pipeline output «${escape(output)}»? Its connections are deleted too.`,
    ).subscribe(() => this.removeOutput(output));
  }

  /** Deletes a node → node flow after a confirmation that names both ends. */
  confirmRemoveFlow(id: string) {
    const flow = this.pipeline().flows.get(id);
    if (!flow) {
      return;
    }
    const from = escape(this.flowEnd(flow.from, flow.output));
    const to = escape(this.flowEnd(flow.to, flow.input));
    const transformer = flow.transformer
      ? " " + "Its transformer is deleted too."
      : "";
    this.confirmRemove(
      `Delete connection «${from}» → «${to}»?` + transformer,
    ).subscribe(() => this.removeFlow(id));
  }

  /** Deletes a pipeline input → node flow after a confirmation. */
  confirmRemoveInputFlow(input: string, id: string) {
    const flow = this.pipeline().inputs?.get(input)?.flows?.get(id);
    if (!flow) {
      return;
    }
    const name = escape(input);
    const to = escape(this.flowEnd(flow.to, flow.input));
    this.confirmRemove(
      `Delete connection from pipeline input «${name}» → «${to}»?`,
    ).subscribe(() => this.removeInputFlow(input, id));
  }

  /** `Node title.port` for a flow end; the node id when the node is gone. */
  private flowEnd(node: string, port: string) {
    const title = this.pipeline().nodes.get(node)?.title;
    return `${title || node}.${port}`;
  }

  /** `content` is HTML (see `confirmDelete`): escape values. */
  private confirmRemove(content: string) {
    return confirmDelete(this.dialogs, "Delete?", content).pipe(
      takeUntilDestroyed(this.destroyRef),
    );
  }

  removeFlow(id: string) {
    this.editing.removeFlow(id);
  }

  removeInputFlow(input: string, flow: string) {
    this.editing.removeFlow(flow, { input });
  }

  removeOutput(output: string) {
    this.editing.removeOutput(output);
  }

  toggleInputRequired(id: string) {
    const input = this.pipeline().inputs.get(id);
    this.editing.setInputRequired(id, !input?.required);
  }

  toggleLaunchThumbnail(id: string) {
    const output = this.pipeline().outputs.get(id);
    this.editing.setLaunchThumbnail(id, !output?.launchThumbnail);
  }

  removeInput(input: string) {
    this.editing.removeInput(input);
  }

  removeNode(node: string) {
    this.editing.removeNode(node);

    this.closeDrawler();
  }

  /**
   * Tracks a canvas Node by its key and version: `refreshDeployNode` bumps the
   * version, so a Deploy Node is drawn again with the sockets of its Deploy.
   */
  trackNode(index: number, { key, value }: { key: string; value: Node }) {
    return [key, value.version | 0].join("_");
  }

  /** A Pipeline Input for a Node input, left of the Node. */
  takeOutPipelineInput({
    input,
    node,
  }: {
    input: { id: string; input: NodeInput };
    node: { id: string; node: Node };
  }) {
    const { x, y } = node.node.arrange;
    this.editing.takeOutInput(
      { node: node.id, input: input.id },
      { x: x - 100, y },
    );
  }

  /** A Pipeline Output for a Node output, right of the Node. */
  takeOutPipelineOutput({
    output,
    node,
  }: {
    output: { id: string; output: NodeOutput };
    node: { id: string; node: Node };
  }) {
    const { x, y, w } = node.node.arrange;
    this.editing.takeOutOutput(
      { node: node.id, output: output.id },
      { x: x + (w || UI.node.width) + 100, y: y + 10 },
    );
  }

  /**
   * A click on a canvas node: where items can be moved a modifier click toggles
   * the node in the selection (elsewhere it is ignored); a plain click clears
   * the selection and opens the node's drawer, or closes it when the node is already open. Clicks on empty
   * canvas space are handled by `clickOnGrid`.
   */
  clickOnNode(event: MouseEvent, id: string, node: Node) {
    const target = event.target as HTMLElement;
    if (target.closest("a, button, input, textarea, select")) {
      return;
    }

    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      if (this.arrangeable()) {
        this.toggleSelection(`node:${id}`);
      }
      return;
    }
    this.clearSelection();

    if (this.currentNode() !== node) {
      const launch = this.launches()[id] || this.launch();
      if (launch) {
        this.router.navigate(
          [
            {
              outlets: {
                right: this.launch()
                  ? ["nodes", id]
                  : ["launches", launch._id, "nodes", id],
                left: null,
              },
            },
          ],
          {
            relativeTo: this.route,
          },
        );
      } else {
        this.router.navigate(
          [{ outlets: { right: ["nodes", id], left: null } }],
          {
            relativeTo: this.route,
          },
        );
      }
    } else {
      this.closeDrawler();
    }
  }

  /**
   * A node's width while its grip is dragged (#321, #855); saved on release. The
   * default width is stored as no width, like old pipelines.
   */
  setNodeWidth(id: string, width: number, done: boolean) {
    if (typeof width !== "number") {
      return;
    }
    this.setWidth(
      this.pipeline().nodes.get(id),
      width === UI.node.width ? undefined : width,
      done,
    );
  }

  /**
   * A multi-line widget's rows while its grip is dragged (#670); saved on
   * release (`done`). The default rows are not stored. The record is
   * replaced, not changed: its plain copy shares it.
   */
  setNodeRows(id: string, input: string, rows: number, done: boolean) {
    const node = this.pipeline().nodes.get(id);
    if (!node || !this.arrangeable()) {
      return;
    }
    node.arrange ??= new Arrange({ x: 0, y: 0 });
    const { [input]: _, ...others } = node.arrange.rows ?? {};
    const next =
      rows === MULTILINE_ROWS.min ? others : { ...others, [input]: rows };
    node.arrange.rows = Object.keys(next).length > 0 ? next : undefined;
    if (done) {
      this.save();
    } else {
      this.moves.update((count) => count + 1);
    }
  }

  /**
   * Where a grip's drag started (#839): the place of the input it resizes.
   */
  private gripOrigin: { id: string; x: number; y: number } | null = null;

  /**
   * An input's width and editor height from its bottom-right grip (#629,
   * #669, #839); `null`s go back to the size of its content. The input is
   * placed by its port, the middle of its right side: it moves by what the
   * box has grown (`grown`), so its top-left corner stays under the canvas.
   */
  setInputSize(
    id: string,
    width: number | null,
    height: number | null,
    done: boolean,
    grown?: { x: number; y: number },
  ) {
    const input = this.pipeline().inputs.get(id);
    if (!input || !this.arrangeable()) {
      return;
    }
    input.arrange ??= new Arrange({ x: 0, y: 0 });
    input.arrange.h = height ?? undefined;
    if (grown) {
      if (this.gripOrigin?.id !== id) {
        const { x, y } = input.arrange;
        this.gripOrigin = { id, x, y };
      }
      input.arrange.x = this.gripOrigin.x + grown.x;
      input.arrange.y = this.gripOrigin.y + grown.y / 2;
    }
    if (done) {
      this.gripOrigin = null;
    }
    this.setWidth(input, width ?? undefined, done);
  }

  /** An output's width (#525, #855); `null` goes back to the size of its title. */
  setOutputWidth(id: string, width: number | null, done: boolean) {
    this.setWidth(this.pipeline().outputs.get(id), width ?? undefined, done);
  }

  /** A box's width while it is dragged; saved on release (`done`). */
  private setWidth(
    item: { arrange: Arrange } | undefined,
    width: number | undefined,
    done: boolean,
  ) {
    if (!item || !this.arrangeable()) {
      return;
    }
    item.arrange ??= new Arrange({ x: 0, y: 0 });
    item.arrange.w = width;
    if (done) {
      this.save();
    } else {
      this.moves.update((count) => count + 1);
    }
  }

  /** The selected nodes' ids, for grouping. */
  readonly selectedNodes = computed<string[]>(() => {
    const { nodes } = this.pipeline();
    return [...this.selection()]
      .map(splitKey)
      .filter(([type, id]) => type === "node" && nodes.has(id))
      .map(([, id]) => id);
  });

  /**
   * Wraps the selected nodes in a new group (#330) around their boxes.
   */
  groupSelection() {
    if (!this.editable()) {
      return;
    }
    const boxes = this.nodeBoxes(this.selectedNodes());
    const frame = frameAround(boxes);
    if (!frame) {
      return;
    }
    const pipeline = this.pipeline();
    pipeline.layout ??= new Layout();
    pipeline.layout.groups ??= new Map();
    const id = `group_${sid(6)}`;
    pipeline.layout.groups.set(
      id,
      toInstance({ title: "Group", ...frame }, LayoutGroup),
    );
    this.save();
    // A new group is ready to be named.
    this.startRenameGroup(id);
  }

  /**
   * Drags a group's bar (moves the frame and the nodes it holds) or its
   * corner (resizes the frame; nodes then in it belong to it). One save on
   * release. The pointer is read against the viewport at the press.
   */
  dragGroup(event: PointerEvent, id: string, mode: "move" | "resize") {
    const pipeline = this.pipeline();
    const group = pipeline.layout?.groups?.get(id);
    if (!group || !this.arrangeable() || event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget as HTMLElement;
    const view = this.canvasView();
    const start = toCanvas(view, { x: event.clientX, y: event.clientY });
    const frame = { x: group.x, y: group.y, w: group.w, h: group.h };
    const members =
      mode === "move"
        ? groupMembers(pipeline, group).map((node) => {
            const arrange = pipeline.nodes.get(node).arrange;
            return { arrange, x: arrange.x, y: arrange.y };
          })
        : [];
    let moved = false;
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      // A pointer the browser doesn't track (synthetic): moves still arrive.
    }

    const move = (e: PointerEvent) => {
      const at = toCanvas(view, { x: e.clientX, y: e.clientY });
      const dx = Math.round(at.x - start.x);
      const dy = Math.round(at.y - start.y);
      moved ||= dx !== 0 || dy !== 0;
      if (mode === "move") {
        assign(group, { x: frame.x + dx, y: frame.y + dy });
        for (const m of members) {
          assign(m.arrange, { x: m.x + dx, y: m.y + dy });
        }
      } else {
        assign(group, {
          w: Math.max(GROUP_MIN.w, frame.w + dx),
          h: Math.max(GROUP_MIN.h, frame.h + dy),
        });
      }
      this.moves.update((count) => count + 1);
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      if (moved) {
        this.save();
      }
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  }

  /** Whether the minimap shows (#336); remembered per browser. */
  readonly minimap = signal(readMinimap());
  /** The visible area in canvas px, for the minimap. */
  readonly viewport = signal<Box | null>(null, {
    equal: (a, b) =>
      a === b ||
      (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h),
  });

  toggleMinimap() {
    this.minimap.update((shown) => !shown);
    storeMinimap(this.minimap());
    this.updateViewport();
  }

  /** Reads the scroller's position and size, in canvas px. */
  updateViewport() {
    if (!this.paneRef() || !this.pipeline()) {
      return;
    }
    this.viewport.set(visibleArea(this.canvasView()));
  }

  /** Scrolls so the canvas point is in the middle of the view. */
  centerOn({ x, y }: { x: number; y: number }) {
    const view = this.canvasView();
    applyScroll(
      this.paneRef().nativeElement,
      centeredScroll(view, { x, y }, view.zoom),
    );
    this.updateViewport();
  }

  /** The group colours, in the palette's order (#331). */
  readonly groupColors = GROUP_COLORS;
  /** The group whose title is being edited. */
  readonly renamingGroup = signal<string | null>(null);
  /** The open group dropdown: `color:<id>` or `menu:<id>`. */
  readonly openGroupMenu = signal<string | null>(null);

  /** Tints a node's title bar (#337); gray takes the tint off. */
  setNodeColor(id: string, color: GroupColor) {
    const node = this.pipeline().nodes.get(id);
    if (!node || !this.editable()) {
      return;
    }
    node.arrange ??= new Arrange({ x: 0, y: 0 });
    node.arrange.color = color === "gray" ? undefined : color;
    this.openGroupMenu.set(null);
    this.save();
  }

  setGroupColor(id: string, color: GroupColor) {
    const group = this.pipeline().layout?.groups?.get(id);
    if (!group || !this.editable()) {
      return;
    }
    group.color = color === "gray" ? undefined : color;
    this.openGroupMenu.set(null);
    this.save();
  }

  startRenameGroup(id: string) {
    this.openGroupMenu.set(null);
    this.renamingGroup.set(id);
    // The field shows on the next render.
    afterNextRender(
      () => {
        const field =
          this.paneRef().nativeElement.querySelector<HTMLInputElement>(
            `[data-group="${CSS.escape(id)}"] .group-title-field`,
          );
        field?.focus();
        field?.select();
      },
      { injector: this.injector },
    );
  }

  /** A blank title keeps the old one. */
  renameGroup(id: string, title: string) {
    const group = this.pipeline().layout?.groups?.get(id);
    if (this.renamingGroup() !== id) {
      return;
    }
    this.renamingGroup.set(null);
    if (group && title.trim() && title.trim() !== group.title) {
      group.title = title.trim();
      this.save();
    }
  }

  /** Fits the frame to the nodes it holds now. */
  fitGroup(id: string) {
    const pipeline = this.pipeline();
    const group = pipeline.layout?.groups?.get(id);
    this.openGroupMenu.set(null);
    const frame = group
      ? frameAround(this.nodeBoxes(groupMembers(pipeline, group)))
      : null;
    if (frame) {
      assign(group, frame);
      this.save();
    }
  }

  /** Removes the frame and keeps its nodes. */
  ungroup(id: string) {
    this.openGroupMenu.set(null);
    if (this.pipeline().layout?.groups?.delete(id)) {
      this.save();
    }
  }

  /** Removes the frame and the nodes it holds, after one confirmation. */
  confirmDeleteGroup(id: string) {
    this.openGroupMenu.set(null);
    const pipeline = this.pipeline();
    const group = pipeline.layout?.groups?.get(id);
    if (!group) {
      return;
    }
    const nodes = groupMembers(pipeline, group);
    const title = escape(group.title);
    const count = nodes.length;
    this.confirmRemove(
      `Delete group «${title}» and its ${count} nodes? Their connections are deleted too.`,
    ).subscribe(() => {
      for (const node of nodes) {
        this.removeNode(node);
      }
      pipeline.layout.groups.delete(id);
      this.save();
    });
  }

  /** Nodes' boxes on the canvas, from their layout as the minimap draws them. */
  private nodeBoxes(ids: string[]) {
    const { nodes } = this.pipeline();
    return ids.map((id) => nodeBox(nodes.get(id)));
  }

  /** How many nodes a group's frame holds (#329). */
  groupNodeCount(group: LayoutGroup): number {
    return groupMembers(this.pipeline(), group).length;
  }

  /** Collapses a node to its title bar, or expands it (#320). */
  setCollapsed(id: string, collapsed: boolean) {
    const node = this.pipeline().nodes.get(id);
    // The node offers the toggle only where the canvas can be arranged.
    if (!node || !this.arrangeable()) {
      return;
    }
    node.arrange ??= new Arrange({ x: 0, y: 0 });
    node.arrange.collapsed = collapsed || undefined;
    this.save();
  }

  /**
   * A wire dropped on a collapsed node joins its first featured input that
   * takes the wire's type and has no wire yet, else the first that takes it.
   */
  dropOnCollapsed(id: string) {
    const pipeline = this.pipeline();
    const node = pipeline.nodes.get(id);
    const flow = this.flow();
    const accepts = flow ? this.flowAccepts(flow) : null;
    if (!node || !accepts) {
      return;
    }
    const wired = (key: string) =>
      [...(pipeline.flows?.values() ?? [])].some(
        (f) => f.to === id && f.input === key,
      ) ||
      [...(pipeline.inputs?.values() ?? [])].some((i) =>
        [...(i.flows?.values() ?? [])].some(
          (f) => f.to === id && f.input === key,
        ),
      );
    const fits = [...node.inputs.entries()].filter(
      ([, input]) => input.featured && accepts.includes(input.type),
    );
    const [key] = fits.find(([k]) => !wired(k)) ?? fits[0] ?? [];
    if (key) {
      this.addFlow(id, key);
    }
  }

  /**
   * A node's inline widget changed an input value. Writes it by the Launch
   * Request values rule, as a new map so the canvas re-reads it; `null` or
   * the default drops it, so the input falls back to its default.
   */
  setNodeInput(node: string, input: string, value: Primitive | null) {
    if (!this.editable()) {
      return;
    }
    this.values.setNodeInput(node, input, value);
    this.save(this);
  }

  setNodeOutput(node: string, output: string, value: Primitive) {
    if (!this.editable()) {
      return;
    }
    this.values.setNodeOutput(node, output, value);
    this.save();
  }

  /**
   * A click on empty canvas space. Panning captures the pointer on the
   * scroll container, so the click lands there rather than on the grid.
   */
  clickOnGrid(event: MouseEvent) {
    const empty: (Element | null)[] = [
      this.gridRef().nativeElement,
      this.gridRef().nativeElement.ownerSVGElement,
      this.paneRef().nativeElement,
      this.nodesRef().nativeElement,
    ];
    if (empty.includes(event.target as Element)) {
      this.clearSelection();
      this.closeDrawler();
    }
  }

  closeDrawler() {
    this.router.navigate([{ outlets: { left: null, right: null } }], {
      relativeTo: this.route,
    });
  }

  /** Saves where the canvas is scrolled; no other view shows it. */
  updateLayoutPosition({ left, top }: { left: number; top: number }) {
    const pipeline = this.pipeline();
    pipeline.layout ??= new Layout();
    assign(pipeline.layout, { left, top });
    this.saveLayout();
  }

  ngAfterViewInit() {
    // After the first render, when the scroller has its size.
    queueMicrotask(() => this.updateViewport());
  }

  onResize() {
    this.updateViewport();
  }

  /** Saves the zoom; the canvas reads it back to scale and label. */
  updateLayoutZoom(zoom: number) {
    const pipeline = this.pipeline();
    pipeline.layout ??= new Layout();
    assign(pipeline.layout, { zoom });
    this.saveLayout();
    this.moves.update((count) => count + 1);
    queueMicrotask(() => this.updateViewport());
  }

  async pasteFromClipboard(event: ClipboardEvent) {
    // Nodes copied on a canvas go at the pointer.
    const clip = clipFromText(event.clipboardData?.getData("text/plain"));
    if (clip) {
      if (this.editable() && !isEditable(event.target)) {
        event.preventDefault();
        this.paste(clip, this.pointerPoint());
      }
      return;
    }

    let clipboardItems: Array<ClipboardItem | File> = [];

    if (typeof navigator?.clipboard?.read === "function") {
      try {
        clipboardItems = await navigator.clipboard.read();
      } catch (error) {
        console.error("Failed to read from clipboard", error);
        return;
      }
    } else if (event.clipboardData?.files) {
      clipboardItems = Array.from(event.clipboardData.files);
    }

    // A Node pasted as YAML goes in like one added from the catalog.
    const validate = validateNode;
    for (const item of clipboardItems) {
      if (item instanceof ClipboardItem) {
        for (const type of item.types) {
          switch (type) {
            case "text/plain": {
              const blob = await item.getType(type);
              const text = await blob.text();
              try {
                const data = YAML.parse(text) as object;
                if (validate(data)) {
                  const node = toInstance(
                    {
                      ...data,
                      arrange: {
                        x: random(100, 400),
                        y: random(100, 200),
                      },
                    },
                    Node,
                  );
                  this.editing.addNode(node);
                } else {
                  const { errors } = validate;
                  console.error(errors);
                }
              } catch (e) {
                console.error(e);
              }
              break;
            }
            default:
          }
        }
      }
    }
  }

  onBeforeUnload(event: BeforeUnloadEvent) {
    const status = this.projectManager.status();
    if (status !== null && status !== "saved") {
      event.preventDefault();
      event.returnValue = "";
    }
  }
}
