import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  OnDestroy,
  TemplateRef,
  ChangeDetectionStrategy,
  inject,
  DestroyRef,
  DOCUMENT,
  signal,
  viewChild,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Location } from "@angular/common";
import { ActivatedRoute, Router, RouterOutlet } from "@angular/router";
import { TuiDialogService } from "@taiga-ui/core";
import { confirmDelete } from "src/utils/confirm-delete";
import { assign, escape, isEmpty, mapValues, random } from "lodash";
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
import { AppConfig } from "src/models/app-config";
import { Arrange } from "src/models/arrange";
import { Launch } from "src/models/launch";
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
import { Project } from "src/models/project";
import { UserRole } from "src/models/user";
import { validateNode } from "src/schemas/validators";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { TopbarService } from "src/services/topbar.service";
import { NodeOutputs } from "src/types/node";
import { Box } from "src/types/box";
import { Point } from "src/types/point";
import { Primitive } from "src/types/primitive";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { getLabel } from "src/utils/i18n";
import {
  LaunchState,
  NodeProgress,
  NodeRunState,
  nodeProgress,
} from "src/utils/launch-state";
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
import { inputOffset, nodeBox } from "src/utils/node-layout";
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
import { AssistantComponent } from "../assistant/assistant.component";
import { EditNodeInputsComponent } from "../edit-node-inputs/edit-node-inputs.component";
import { LaunchLogsComponent } from "../launch-logs/launch-logs.component";
import { SelectNodeComponent } from "../select-node/select-node.component";

/** The start of the wire being drawn, as the pipeline editor names it. */
function flowSource({
  type,
  from,
  output,
}: EditPipelineVisualComponent["flow"]): FlowSource {
  return type === "node" ? { node: from, output } : { input: from };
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
  launch: $localize`:@@label.launch_shortcut:Launch (Ctrl/⌘ + Enter)`,
  stopLaunch: $localize`:@@action.stop_launch:Stop the launch`,
  zoomOut: $localize`:@@action.zoom_out_shortcut:Zoom out (Ctrl/⌘ + minus)`,
  zoomIn: $localize`:@@action.zoom_in_shortcut:Zoom in (Ctrl/⌘ + plus)`,
  resetZoom: $localize`:@@action.reset_zoom_shortcut:Reset zoom (Ctrl/⌘ + 0)`,
  fit: $localize`:@@action.fit_to_screen_shortcut:Fit to screen (Shift + 1)`,
  showMinimap: $localize`:@@action.show_minimap:Show minimap`,
  hideMinimap: $localize`:@@action.hide_minimap:Hide minimap`,
  shortcuts: $localize`:@@label.keyboard_shortcuts_key:Keyboard shortcuts (?)`,
  addNode: $localize`:@@action.add_node:Add node`,
  group: $localize`:@@label.group_selection:Group the selected nodes (Ctrl/⌘ + G)`,
  openAssistant: $localize`:@@action.open_assistant:Open AI assistant`,
  closeAssistant: $localize`:@@action.close_assistant:Close AI assistant`,
  showLogs: $localize`:@@action.show_launch_logs:Show launch logs`,
  hideLogs: $localize`:@@action.hide_launch_logs:Hide launch logs`,
  runNode: $localize`:@@action.run_this_node:Run this node`,
  stopNode: $localize`:@@action.stop_this_run:Stop this run`,
  nodeApp: $localize`:@@action.open_node_app:Open node app`,
  nodeColour: $localize`:@@label.node_colour:Node colour`,
  groupColour: $localize`:@@label.group_colour:Group colour`,
  editNode: $localize`:@@action.edit_node:Edit node`,
  refresh: $localize`:@@action.refresh_from_deploy:Refresh from deploy`,
  deleteNode: $localize`:@@action.delete_node:Delete node`,
  deleteFlow: $localize`:@@action.delete_flow:Delete flow`,
  deleteInput: $localize`:@@action.delete_pipeline_input:Delete pipeline input`,
  deleteOutput: $localize`:@@action.delete_pipeline_output:Delete pipeline output`,
  groupMenu: $localize`:@@label.group_actions:Group actions`,
};

/** The named outlets the canvas shows as drawers. */
type Drawer = "left" | "right" | "bottom";

@Component({
  selector: "app-edit-pipeline-visual",
  host: {
    "(document:keydown.escape)": "escape($event)",
    "(document:keydown)": "shortcut($event)",
    "(document:copy)": "copySelection($event)",
    "(document:mousemove)": "move($event)",
    "(document:mouseup)": "stopMove($event)",
    "(click)": "clickOnGrid($event)",
    "(window:resize)": "onResize()",
    "(document:paste)": "pasteFromClipboard($event)",
    "(window:beforeunload)": "onBeforeUnload($event)",
  },
  templateUrl: "./edit-pipeline-visual.component.html",
  styleUrls: ["./edit-pipeline-visual.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
  // One Launch feed per launch for the cards and the drawers of this view.
  providers: [LaunchFeeds],
})
export class EditPipelineVisualComponent implements AfterViewInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly feeds = inject(LaunchFeeds);
  private readonly language = inject(CURRENT_LANGUAGE);

  private readonly dialogs = inject(TuiDialogService);
  private readonly document = inject(DOCUMENT);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  userRole = UserRole;
  hints = CANVAS_HINTS;
  scriptNodeSource = SCRIPT_NODE_SOURCE;
  isDeployNode = isDeployNode;

  /**
   * How each deploy node no longer matches its Deploy, by node key; checked
   * when the pipeline opens. Empty for a node that matches.
   */
  deployProblems: Record<string, string[]> = {};
  ui = UI;
  zoom = { min: MIN_SCALE, max: MAX_SCALE, step: ZOOM_STEP };
  selectNodeComponent = SelectNodeComponent;
  editNodeComponent = EditNodeComponent;
  editNodeInputsComponent = EditNodeInputsComponent;
  launchLogsComponent = LaunchLogsComponent;

  progress: {
    launching: boolean;
    interrupting: boolean;
    nodes: {
      launching: {
        [key: string]: boolean;
      };
    };
  } = { launching: false, interrupting: false, nodes: { launching: {} } };
  error: Error;

  launch!: Launch;
  /** On the launch page: Stop succeeded, so the button stays hidden. */
  interrupted = false;

  /**
   * On the launch page: the Launch feed of the launch and of all its nodes,
   * whether their cards are rendered or not.
   */
  private readonly launchFeed = signal<LaunchFeed | null>(null);
  private launchNodes: NodeFeed[] = [];
  private launchChanges: Subscription | null = null;
  /** The shown launch's run time and recorded run. */
  private readonly clock: RunClock;
  private clockChanges: Subscription | null = null;
  /** Saves the project, then starts its launches. */
  private readonly starter: LaunchStarter;

  /**
   * Time since the launch started, while the canvas sees it run; the recorded
   * total when it opens an already finished launch.
   */
  get elapsed(): string | null {
    return this.clock.elapsed;
  }

  /** The launch's recorded run, once it finished (for the info card). */
  get recordedRun() {
    return this.clock.recordedRun;
  }

  launches: {
    [key: string]: Launch;
  } = {};

  modal!: EditNodeComponent | SelectNodeComponent | null;

  drawlers: {
    left: SelectNodeComponent | null;
    right: EditNodeComponent | null;
    bottom: AssistantComponent | null;
  } = { left: null, right: null, bottom: null };

  /** The open drawers, the most recently opened last: Esc closes from the end. */
  private drawerOrder: Drawer[] = [];

  state: "default" | "flow" = "default";
  subscriptions: Subscription[] = [];

  /**
   * The canvas edits the pipeline: the project page sets it in route data.
   * Only the owner or an admin reaches that page (`loadProject` on the
   * backend answers 404 to anyone else), so no ownership check is needed.
   */
  editable = false;
  /** Nodes open their runs on click: everywhere but the scheme page. */
  runs = false;

  project!: Project;
  pipeline!: Pipeline;
  launchRequest!: LaunchRequest;
  currentNode!: Node;

  /** Structural edits of the shown pipeline; each one is saved. */
  private editing!: PipelineEditor;
  private values!: LaunchValues;
  private editingChanges: Subscription | null = null;

  /**
   * Nodes, inputs and outputs picked with the marquee or Shift/Cmd + click,
   * keyed `node:<id>`, `input:<id>` or `output:<id>`; they move together.
   */
  selection = new Set<string>();
  private selectionBase = new Set<string>();

  flow: { type: "node" | "input"; from?: string; output?: string } | null =
    null;
  mouse: { x: number; y: number } | null = null;

  /**
   * The open node search: where its node goes on the canvas (`x`, `y`), where
   * the popover sits in the viewport, and the wire to connect, if any.
   */
  search: {
    x: number;
    y: number;
    left: number;
    top: number;
    flow: EditPipelineVisualComponent["flow"];
    accepts: string[] | null;
    added: number;
  } | null = null;

  readonly drawlerRight = viewChild.required<RouterOutlet>("drawlerRight");

  /** Run state and the Launch action, shown in the app top bar. */
  readonly topbarActions =
    viewChild.required<TemplateRef<unknown>>("topbarActions");
  private readonly topbar = inject(TopbarService);

  readonly nodesRef =
    viewChild.required<ElementRef<HTMLDivElement>>("nodesRef");

  readonly paneRef = viewChild.required<ElementRef<HTMLElement>>("paneRef");

  readonly gridRef = viewChild.required<ElementRef<SVGRectElement>>("gridRef");

  constructor(
    private projectManager: ProjectManager,
    public config: AppConfig,
    private route: ActivatedRoute,
    private http: HttpService,
    private router: Router,
    private cd: ChangeDetectorRef,
    private location: Location,
  ) {
    this.starter = new LaunchStarter(httpProjectLaunches(http), projectManager);
    this.clock = new RunClock(httpLaunchRuns(http));
  }

  ngOnInit() {
    this.clockChanges = this.clock.changed.subscribe(() =>
      this.cd.detectChanges(),
    );
    this.topbar.setActions(this.topbarActions());
    this.route.data.subscribe(
      ({ project, launch, launches, editable, runs }) => {
        [
          this.project,
          this.pipeline,
          this.launchRequest,
          this.launch,
          this.launches,
          this.editable,
          this.runs,
        ] = [
          project || launch.project,
          project?.pipeline || launch.pipeline,
          project?.launchRequest || launch.launchRequest,
          launch,
          launches || {},
          !!editable,
          !!runs,
        ];
        this.edit(this.pipeline, this.launchRequest);
        this.interrupted = false;
        this.clock.follow(this.launch ?? null);
        this.followLaunch(this.launch ?? null);
        if (this.editable) {
          this.checkDeployNodes();
        }

        if (this.editable && this.pipeline.nodes.size <= 0) {
          setTimeout(() => {
            this.router.navigate([{ outlets: { left: ["add-node"] } }], {
              relativeTo: this.route,
            });
          }, 500);
        }
      },
    );

    this.drawlerRight()
      .activateEvents.pipe(
        map(() => this.drawlerRight().activatedRoute),
        filter(({ component }) => component === EditNodeInputsComponent),
        switchMap(({ data }) => data),
      )
      .subscribe(({ node: { node } }) => (this.currentNode = node));

    this.drawlerRight().deactivateEvents.subscribe(() => {
      this.currentNode = null;
      this.cd.detectChanges();
    });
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
    const { nodes, inputs, outputs } = this.pipeline;
    for (const key of [...this.selection]) {
      const [type, id] = splitKey(key);
      const exists =
        type === "node"
          ? nodes.has(id)
          : type === "input"
            ? !!inputs?.has(id)
            : type === "output"
              ? !!outputs?.has(id)
              : true;
      if (!exists) {
        this.selection.delete(key);
      }
    }
  }

  back() {
    this.router.navigate([{ outlets: { primary: [] } }], {
      relativeTo: this.route,
    });
  }

  drawerOpened<D extends Drawer>(
    drawer: D,
    component: EditPipelineVisualComponent["drawlers"][D],
  ) {
    this.drawlers = { ...this.drawlers, [drawer]: component };
    this.drawerOrder = [
      ...this.drawerOrder.filter((d) => d !== drawer),
      drawer,
    ];
  }

  drawerClosed(drawer: Drawer) {
    this.drawlers = { ...this.drawlers, [drawer]: null };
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
  get startNodes(): string[] {
    const inclusive = this.launch?.launchRequest?.inclusive?.nodes ?? [];
    return inclusive.length > 0
      ? inclusive
      : (this.pipeline.start?.nodes ?? []);
  }

  /** The launch state from its Launch feed, for the top bar pill. */
  get launchState(): LaunchState | null {
    return (
      this.launchFeed()?.launchState({
        nodes: [...this.pipeline.nodes.keys()],
        flows: [...(this.pipeline.flows?.values() ?? [])],
        start: this.startNodes,
      }) ?? null
    );
  }

  /** Done, failed and running nodes of the launch, for the info card. */
  get nodeProgress(): NodeProgress {
    return nodeProgress(
      [...this.pipeline.nodes.keys()],
      this.launchFeed()?.states() ?? {},
    );
  }

  /**
   * A node's run state, for its wires: in the shown launch, else in the
   * node's own run from the editor.
   */
  nodeState(id: string): NodeRunState | null {
    const launch = this.launch ?? this.launches[id];
    return launch ? (this.feeds.peek(launch._id)?.states()[id] ?? null) : null;
  }

  /**
   * Stop is offered while the canvas sees the launch run, the same state the
   * pill shows: on a reload of a finished launch no event clears it otherwise.
   */
  get stoppable(): boolean {
    return !!this.launch && !this.interrupted && this.launchState === "running";
  }

  /** Watches every node of the shown launch; `null` stops. */
  private followLaunch(launch: Launch | null) {
    if (launch && launch._id === this.launchFeed()?.launch) {
      return;
    }
    this.unfollowLaunch();
    if (launch) {
      const feed = this.feeds.open(launch._id);
      this.launchFeed.set(feed);
      // The clock follows the launch state as node states arrive.
      this.launchChanges = feed.changes.subscribe(() => {
        this.clock.sync(this.launchState);
        this.cd.detectChanges();
      });
      this.launchNodes = [...launch.pipeline.nodes.keys()].map((node) =>
        this.feeds.watch(launch._id, node),
      );
    }
  }

  private unfollowLaunch() {
    this.launchChanges?.unsubscribe();
    this.launchChanges = null;
    this.launchNodes.forEach((node) => node.release());
    this.launchNodes = [];
    this.launchFeed()?.release();
    this.launchFeed.set(null);
  }

  showNodeLog(id: string) {
    const launch = this.launches[id] || this.launch;
    if (!launch) {
      return;
    }
    const right =
      // The launch page's drawers hang off the Launch itself.
      this.launch
        ? ["nodes", id, "logs"]
        : ["launches", launch._id, "nodes", id, "logs"];
    this.router.navigate([{ outlets: { right, left: null } }], {
      relativeTo: this.route,
    });
  }

  ngOnDestroy() {
    this.topbar.clearActions(this.topbarActions());
    this.unfollowLaunch();
    this.clock.stop();
    this.clockChanges?.unsubscribe();
    this.unsubscribe();
    this.editingChanges?.unsubscribe();
  }

  private unsubscribe() {
    this.subscriptions.forEach((s) => s.unsubscribe());
  }

  itemMoving(key: string, arrange: Point, { x, y }: Point) {
    if (!this.selection.has(key)) {
      this.selection.clear();
    }
    this.moveSelection(key, arrange, { x, y });
    this.cd.detectChanges();
  }

  itemMoved(key: string, arrange: Point, { x, y }: Point) {
    this.moveSelection(key, arrange, { x, y });
    this.save();
  }

  /** Moves the dragged item and shifts the other selected items along. */
  private moveSelection(key: string, arrange: Point, { x, y }: Point) {
    const [dx, dy] = [x - arrange.x, y - arrange.y];
    assign(arrange, { x, y });
    for (const other of this.selection) {
      const position = other !== key ? this.arrangeOf(other) : null;
      if (position) {
        assign(position, { x: position.x + dx, y: position.y + dy });
      }
    }
  }

  /** Canvas position of a selected item by its selection key. */
  private arrangeOf(key: string): Point | undefined {
    const [type, id] = splitKey(key);
    const { nodes, inputs, outputs } = this.pipeline;
    const items = { node: nodes, input: inputs, output: outputs }[type] as
      | Map<string, { arrange: Point }>
      | undefined;
    return items?.get(id)?.arrange;
  }

  startAreaSelection() {
    this.selectionBase = new Set(this.selection);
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
    this.selection = selection;
    this.cd.detectChanges();
  }

  toggleSelection(id: string) {
    if (this.selection.has(id)) {
      this.selection.delete(id);
    } else {
      this.selection.add(id);
    }
    this.cd.detectChanges();
  }

  /** Shift/Cmd + click on a pipeline input or output toggles it. */
  togglePick(event: MouseEvent, key: string) {
    const target = event.target as HTMLElement;
    if (
      this.editable &&
      (event.shiftKey || event.metaKey || event.ctrlKey) &&
      !target.closest("a, button, input, textarea, select")
    ) {
      this.toggleSelection(key);
    }
  }

  clearSelection() {
    if (this.selection.size > 0) {
      this.selection.clear();
      this.cd.detectChanges();
    }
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
    if (this.modal) {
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
  shortcutsOpen = false;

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
    const editing = this.editable;
    switch (canvasShortcut(event)) {
      case "delete":
        if (editing && this.selection.size > 0) {
          event.preventDefault();
          this.confirmRemoveSelection();
        }
        break;
      case "select-all":
        if (editing) {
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
          !this.progress.launching &&
          isEmpty(this.launches) &&
          this.pipeline.nodes.size > 0
        ) {
          event.preventDefault();
          this.run();
        }
        break;
      case "help":
        event.preventDefault();
        this.shortcutsOpen = true;
        this.cd.detectChanges();
        break;
    }
  }

  /** Last pointer position over the page, for pasting at it. */
  private pointer: { clientX: number; clientY: number } | null = null;

  private selectedClip() {
    const ids = [...this.selection]
      .map(splitKey)
      .filter(([type]) => type === "node")
      .map(([, id]) => id);
    return copyNodes(this.pipeline, this.launchRequest, ids);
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
    if (!this.editable || !onCanvas || isEditable(target) || text) {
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
      this.pipeline.layout?.zoom || 1,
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
    this.selection = new Set(ids.map((id) => `node:${id}`));
    this.cd.detectChanges();
  }

  selectAll() {
    const { nodes, inputs, outputs } = this.pipeline;
    this.selection = new Set([
      ...[...nodes.keys()].map((id) => `node:${id}`),
      ...[...(inputs?.keys() ?? [])].map((id) => `input:${id}`),
      ...[...(outputs?.keys() ?? [])].map((id) => `output:${id}`),
    ]);
    this.cd.detectChanges();
  }

  /** Deletes the selected nodes, inputs and outputs after one confirmation. */
  confirmRemoveSelection() {
    const keys = [...this.selection];
    if (keys.length === 1) {
      const [type, id] = splitKey(keys[0]);
      if (type === "node" && this.pipeline.nodes.has(id)) {
        this.confirmRemoveNode(id, this.pipeline.nodes.get(id));
      } else if (type === "input") {
        this.confirmRemoveInput(id);
      } else if (type === "output") {
        this.confirmRemoveOutput(id);
      }
      return;
    }
    const count = keys.length;
    this.confirmRemove(
      $localize`:@@message.confirm_delete_selection:Delete ${count}:count: selected items? Their connections are deleted too.`,
    ).subscribe(() => {
      for (const key of keys) {
        const [type, id] = splitKey(key);
        if (type === "node" && this.pipeline.nodes.has(id)) {
          this.removeNode(id);
        } else if (type === "input" && this.pipeline.inputs?.has(id)) {
          this.removeInput(id);
        } else if (type === "output" && this.pipeline.outputs?.has(id)) {
          this.removeOutput(id);
        }
      }
    });
  }

  private save() {
    this.projectManager.markDirty();
  }

  run() {
    if (this.pipeline.start.nodes.length === 0) {
      this.dialogs
        .open(
          $localize`:@@message.select_start_node:Enable Auto start for at least one node before launching.`,
          {
            label: $localize`:@@message.no_start_node:No start node selected`,
            size: "s",
          },
        )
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

    this.progress.launching = true;
    this.cd.detectChanges();

    this.starter
      .pipeline(this.project._id)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.launching = false;
          this.cd.detectChanges();
        }),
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
      this.error = err;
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
    this.progress.interrupting = true;
    this.cd.detectChanges();

    this.http
      .post(`launches/${this.launch._id}/interrupt`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.interrupting = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: () => {
          this.interrupted = true;
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }

  runNode(node: string) {
    this.progress.nodes.launching[node] = true;
    this.cd.detectChanges();

    this.starter
      .node(this.project._id, node)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.nodes.launching[node] = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: (launch) => {
          this.launches[node] = launch;
          this.cd.detectChanges();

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
    const launch = this.launches[node];
    this.progress.nodes.launching[node] = true;
    this.cd.detectChanges();

    this.http
      .post(`launches/${launch._id}/interrupt`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.nodes.launching[node] = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: () => this.hideNodeLaunch(node, launch),
        error: (err) => {
          if (err instanceof NotFoundError) {
            this.hideNodeLaunch(node, launch);
          } else {
            this.error = err;
          }
        },
      });
  }

  private hideNodeLaunch(node: string, launch: Launch) {
    if (this.launches[node] !== launch) {
      return;
    }
    delete this.launches[node];
    this.cd.detectChanges();

    this.saveUrlState();
  }

  saveUrlState() {
    const params: { [key: string]: string } = {};
    if (!isEmpty(this.launches)) {
      const launches = mapValues(this.launches, (l) => l._id);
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

    this.projectManager.markDirty();

    delete this.launches[node];
    this.cd.detectChanges();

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
      node$
        .pipe(
          delay(UI_DELAY),
          finalize(() => {
            this.cd.detectChanges();
          }),
        )
        .subscribe({
          next: (node) => {
            const id = this.editing.addNode(node, { at: { x: left, y: top } });
            added?.(id, node);
          },
          error: (err) => (this.error = err),
        });
    }
  }

  private loadDeploy(ref: NodeDeploy) {
    return this.http
      .get(deploySocketsPath(ref))
      .pipe(map((obj) => toInstance(obj as object, DeployNode)));
  }

  private checkDeployNodes() {
    this.deployProblems = {};
    for (const [key, node] of this.pipeline.nodes) {
      if (!isDeployNode(node) || !node.deploy) {
        continue;
      }
      this.loadDeploy(node.deploy).subscribe({
        next: (deploy) => {
          this.deployProblems[key] = deployProblems(node, deploy);
          this.cd.detectChanges();
        },
        error: () => {
          this.deployProblems[key] = [
            $localize`:@@message.deploy_unavailable:the Deploy is not found`,
          ];
          this.cd.detectChanges();
        },
      });
    }
  }

  /**
   * Re-copies a deploy node's sockets from its Deploy and drops the wires and
   * values of the sockets the Deploy no longer has.
   */
  refreshDeployNode(key: string) {
    const node = this.pipeline.nodes.get(key);
    this.loadDeploy(node.deploy).subscribe({
      next: (deploy) => {
        refreshFromDeploy(node, deploy);
        node.version = (node.version | 0) + 1;
        this.deployProblems[key] = [];
        this.editing.replaceNode(key, node);
        this.cd.detectChanges();
      },
      error: (err) => (this.error = err),
    });
  }

  startNodeFlow(from: string, output: string) {
    this.flow = { type: "node", from, output };
    this.state = "flow";
  }

  startInputFlow(input: string) {
    this.flow = { type: "input", from: input };
    this.state = "flow";
  }

  move(event: MouseEvent) {
    this.pointer = { clientX: event.clientX, clientY: event.clientY };
    if (this.state === "flow") {
      this.mouse = this.eventPoint(event);
    }
  }

  stopMove(event?: MouseEvent) {
    if (this.state === "flow") {
      // A wire dropped on empty canvas asks which node to add there.
      if (event && this.onEmptyCanvas(event)) {
        this.openNodeSearch(event, this.flow);
      }
      this.state = "default";
      [this.flow, this.mouse] = [null, null];
    }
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

  openNodeSearch(
    event: MouseEvent,
    flow: EditPipelineVisualComponent["flow"] = null,
  ) {
    if (!flow && !this.onEmptyCanvas(event)) {
      return;
    }
    this.search = {
      ...this.eventPoint(event),
      left: Math.max(16, Math.min(event.clientX, innerWidth - 416)),
      top: Math.max(16, Math.min(event.clientY, innerHeight - 456)),
      flow: flow ? { ...flow } : null,
      accepts: flow ? this.flowAccepts(flow) : null,
      added: 0,
    };
    this.cd.detectChanges();
  }

  closeNodeSearch() {
    this.search = null;
    this.cd.detectChanges();
  }

  /** Input types the wire being drawn can connect to. */
  private flowAccepts(flow: EditPipelineVisualComponent["flow"]) {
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
    const { x, y, flow, accepts, added } = this.search;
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
    if (keepOpen) {
      this.search.added++;
    } else {
      this.search = null;
    }
    this.cd.detectChanges();
  }

  private connectAdded(
    flow: EditPipelineVisualComponent["flow"],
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
    this.editing.connect(flowSource(this.flow), { node: to, input });
    [this.state, this.mouse] = ["default", null];
  }

  editNode(node: string) {
    this.router.navigate(
      [{ outlets: { primary: ["nodes", node, "edit", "script"] } }],
      { relativeTo: this.route },
    );
  }

  confirmRemoveNode(id: string, node: Node) {
    this.confirmRemove(
      $localize`:@@message.confirm_delete_node:Delete node «${escape(getLabel(node.title, this.language))}:title:»? Its connections are deleted too.`,
    ).subscribe(() => this.removeNode(id));
  }

  confirmRemoveInput(input: string) {
    this.confirmRemove(
      $localize`:@@message.confirm_delete_pipeline_input:Delete pipeline input «${escape(input)}:input:»? Its connections are deleted too.`,
    ).subscribe(() => this.removeInput(input));
  }

  confirmRemoveOutput(output: string) {
    this.confirmRemove(
      $localize`:@@message.confirm_delete_pipeline_output:Delete pipeline output «${escape(output)}:output:»? Its connections are deleted too.`,
    ).subscribe(() => this.removeOutput(output));
  }

  /** Deletes a node → node flow after a confirmation that names both ends. */
  confirmRemoveFlow(id: string) {
    const flow = this.pipeline.flows.get(id);
    if (!flow) {
      return;
    }
    const from = escape(this.flowEnd(flow.from, flow.output));
    const to = escape(this.flowEnd(flow.to, flow.input));
    const transformer = flow.transformer
      ? " " +
        $localize`:@@message.confirm_delete_flow_transformer:Its transformer is deleted too.`
      : "";
    this.confirmRemove(
      $localize`:@@message.confirm_delete_flow:Delete connection «${from}:from:» → «${to}:to:»?` +
        transformer,
    ).subscribe(() => this.removeFlow(id));
  }

  /** Deletes a pipeline input → node flow after a confirmation. */
  confirmRemoveInputFlow(input: string, id: string) {
    const flow = this.pipeline.inputs?.get(input)?.flows?.get(id);
    if (!flow) {
      return;
    }
    const name = escape(input);
    const to = escape(this.flowEnd(flow.to, flow.input));
    this.confirmRemove(
      $localize`:@@message.confirm_delete_input_flow:Delete connection from pipeline input «${name}:input:» → «${to}:to:»?`,
    ).subscribe(() => this.removeInputFlow(input, id));
  }

  /** `Node title.port` for a flow end; the node id when the node is gone. */
  private flowEnd(node: string, port: string) {
    const title = this.pipeline.nodes.get(node)?.title;
    return `${title ? getLabel(title, this.language) : node}.${port}`;
  }

  /** `content` is HTML (see `confirmDelete`): escape values. */
  private confirmRemove(content: string) {
    return confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_delete:Delete?`,
      content,
    ).pipe(takeUntilDestroyed(this.destroyRef));
  }

  removeFlow(id: string) {
    this.editing.removeFlow(id);
    this.cd.detectChanges();
  }

  removeInputFlow(input: string, flow: string) {
    this.editing.removeFlow(flow, { input });
    this.cd.detectChanges();
  }

  removeOutput(output: string) {
    this.editing.removeOutput(output);
    this.cd.detectChanges();
  }

  removeInput(input: string) {
    this.editing.removeInput(input);
    this.cd.detectChanges();
  }

  removeNode(node: string) {
    this.editing.removeNode(node);

    this.closeDrawler();
  }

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
    this.cd.detectChanges();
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
    this.cd.detectChanges();
  }

  /**
   * A click on a canvas node: on an editable canvas a modifier click toggles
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
      if (this.editable) {
        this.toggleSelection(`node:${id}`);
      }
      return;
    }
    this.clearSelection();

    if (this.currentNode !== node) {
      const launch = this.launches[id] || this.launch;
      if (launch) {
        this.router.navigate(
          [
            {
              outlets: {
                right: this.launch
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
   * A node's width while its edge is dragged (#321); saved on release. The
   * default width is stored as no width, like old pipelines.
   */
  setNodeWidth(id: string, width: number, done: boolean) {
    if (typeof width !== "number") {
      return;
    }
    this.setWidth(
      this.pipeline.nodes.get(id),
      width === UI.node.width ? undefined : width,
      done,
    );
  }

  /** An input's width (#525); `null` goes back to the size of its content. */
  setInputWidth(id: string, width: number | null, done: boolean) {
    this.setWidth(this.pipeline.inputs.get(id), width ?? undefined, done);
  }

  /**
   * A JSON input's width and editor height (#629); `null`s go back to the
   * size of its content.
   */
  setInputSize(
    id: string,
    width: number | null,
    height: number | null,
    done: boolean,
  ) {
    const input = this.pipeline.inputs.get(id);
    if (!input || !this.editable) {
      return;
    }
    input.arrange ??= new Arrange({ x: 0, y: 0 });
    input.arrange.h = height ?? undefined;
    this.setWidth(input, width ?? undefined, done);
  }

  /** An output's width (#525); `null` goes back to the size of its title. */
  setOutputWidth(id: string, width: number | null, done: boolean) {
    this.setWidth(this.pipeline.outputs.get(id), width ?? undefined, done);
  }

  /** A box's width while it is dragged; saved on release (`done`). */
  private setWidth(
    item: { arrange: Arrange } | undefined,
    width: number | undefined,
    done: boolean,
  ) {
    if (!item || !this.editable) {
      return;
    }
    item.arrange ??= new Arrange({ x: 0, y: 0 });
    item.arrange.w = width;
    if (done) {
      this.save();
    }
    this.cd.detectChanges();
  }

  /** The selected nodes' ids, for grouping. */
  get selectedNodes(): string[] {
    return [...this.selection]
      .map(splitKey)
      .filter(([type, id]) => type === "node" && this.pipeline.nodes.has(id))
      .map(([, id]) => id);
  }

  /**
   * Wraps the selected nodes in a new group (#330) around their boxes.
   */
  groupSelection() {
    if (!this.editable) {
      return;
    }
    const boxes = this.nodeBoxes(this.selectedNodes);
    const frame = frameAround(boxes);
    if (!frame) {
      return;
    }
    this.pipeline.layout ??= new Layout();
    this.pipeline.layout.groups ??= new Map();
    const id = `group_${sid(6)}`;
    this.pipeline.layout.groups.set(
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
    const group = this.pipeline.layout?.groups?.get(id);
    if (!group || !this.editable || event.button !== 0) {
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
        ? groupMembers(this.pipeline, group).map((node) => {
            const arrange = this.pipeline.nodes.get(node).arrange;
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
      this.cd.detectChanges();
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
  minimap = readMinimap();
  /** The visible area in canvas px, for the minimap. */
  viewport: Box | null = null;

  toggleMinimap() {
    this.minimap = !this.minimap;
    storeMinimap(this.minimap);
    this.updateViewport();
  }

  /** Reads the scroller's position and size, in canvas px. */
  updateViewport() {
    if (!this.paneRef()) {
      return;
    }
    this.viewport = visibleArea(this.canvasView());
    this.cd.detectChanges();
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
  renamingGroup: string | null = null;
  /** The open group dropdown: `color:<id>` or `menu:<id>`. */
  openGroupMenu: string | null = null;

  /** Tints a node's title bar (#337); gray takes the tint off. */
  setNodeColor(id: string, color: GroupColor) {
    const node = this.pipeline.nodes.get(id);
    if (!node || !this.editable) {
      return;
    }
    node.arrange ??= new Arrange({ x: 0, y: 0 });
    node.arrange.color = color === "gray" ? undefined : color;
    this.openGroupMenu = null;
    this.save();
    this.cd.detectChanges();
  }

  setGroupColor(id: string, color: GroupColor) {
    const group = this.pipeline.layout?.groups?.get(id);
    if (!group || !this.editable) {
      return;
    }
    group.color = color === "gray" ? undefined : color;
    this.openGroupMenu = null;
    this.save();
    this.cd.detectChanges();
  }

  startRenameGroup(id: string) {
    this.openGroupMenu = null;
    this.renamingGroup = id;
    this.cd.detectChanges();
    const field = this.paneRef()?.nativeElement.querySelector<HTMLInputElement>(
      `[data-group="${CSS.escape(id)}"] .group-title-field`,
    );
    field?.focus();
    field?.select();
  }

  /** A blank title keeps the old one. */
  renameGroup(id: string, title: string) {
    const group = this.pipeline.layout?.groups?.get(id);
    if (this.renamingGroup !== id) {
      return;
    }
    this.renamingGroup = null;
    if (group && title.trim() && title.trim() !== group.title) {
      group.title = title.trim();
      this.save();
    }
    this.cd.detectChanges();
  }

  /** Fits the frame to the nodes it holds now. */
  fitGroup(id: string) {
    const group = this.pipeline.layout?.groups?.get(id);
    this.openGroupMenu = null;
    const frame = group
      ? frameAround(this.nodeBoxes(groupMembers(this.pipeline, group)))
      : null;
    if (frame) {
      assign(group, frame);
      this.save();
    }
    this.cd.detectChanges();
  }

  /** Removes the frame and keeps its nodes. */
  ungroup(id: string) {
    this.openGroupMenu = null;
    if (this.pipeline.layout?.groups?.delete(id)) {
      this.save();
    }
    this.cd.detectChanges();
  }

  /** Removes the frame and the nodes it holds, after one confirmation. */
  confirmDeleteGroup(id: string) {
    this.openGroupMenu = null;
    const group = this.pipeline.layout?.groups?.get(id);
    if (!group) {
      return;
    }
    const nodes = groupMembers(this.pipeline, group);
    const title = escape(group.title);
    const count = nodes.length;
    this.confirmRemove(
      $localize`:@@message.confirm_delete_group:Delete group «${title}:title:» and its ${count}:count: nodes? Their connections are deleted too.`,
    ).subscribe(() => {
      for (const node of nodes) {
        this.removeNode(node);
      }
      this.pipeline.layout.groups.delete(id);
      this.save();
      this.cd.detectChanges();
    });
  }

  /** Nodes' boxes on the canvas, from their layout as the minimap draws them. */
  private nodeBoxes(ids: string[]) {
    return ids.map((id) => nodeBox(this.pipeline.nodes.get(id)));
  }

  /** How many nodes a group's frame holds (#329). */
  groupNodeCount(group: LayoutGroup): number {
    return groupMembers(this.pipeline, group).length;
  }

  /** Collapses a node to its title bar, or expands it (#320). */
  setCollapsed(id: string, collapsed: boolean) {
    const node = this.pipeline.nodes.get(id);
    // The node offers the toggle only to people who can edit (canEdit).
    if (!node || !this.editable) {
      return;
    }
    node.arrange ??= new Arrange({ x: 0, y: 0 });
    node.arrange.collapsed = collapsed || undefined;
    this.save();
    this.cd.detectChanges();
  }

  /**
   * A wire dropped on a collapsed node joins its first featured input that
   * takes the wire's type and has no wire yet, else the first that takes it.
   */
  dropOnCollapsed(id: string) {
    const node = this.pipeline.nodes.get(id);
    const accepts = this.flow ? this.flowAccepts(this.flow) : null;
    if (!node || !accepts) {
      return;
    }
    const wired = (key: string) =>
      [...(this.pipeline.flows?.values() ?? [])].some(
        (f) => f.to === id && f.input === key,
      ) ||
      [...(this.pipeline.inputs?.values() ?? [])].some((i) =>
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
    if (!this.editable) {
      return;
    }
    this.values.setNodeInput(node, input, value);
    this.projectManager.markDirty(this);
    this.cd.detectChanges();
  }

  setNodeOutput(node: string, output: string, value: Primitive) {
    this.values.setNodeOutput(node, output, value);

    this.cd.detectChanges();
    this.projectManager.markDirty();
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

  updateLayoutPosition({ left, top }: { left: number; top: number }) {
    this.pipeline.layout ??= new Layout();
    assign(this.pipeline.layout, { left, top });
    this.save();
  }

  ngAfterViewInit() {
    // After the first render, when the scroller has its size.
    queueMicrotask(() => this.updateViewport());
  }

  onResize() {
    this.updateViewport();
  }

  updateLayoutZoom(zoom: number) {
    this.pipeline.layout ??= new Layout();
    assign(this.pipeline.layout, { zoom });
    this.save();
    queueMicrotask(() => this.updateViewport());
  }

  async pasteFromClipboard(event: ClipboardEvent) {
    // Nodes copied on a canvas go at the pointer.
    const clip = clipFromText(event.clipboardData?.getData("text/plain"));
    if (clip) {
      if (this.editable && !isEditable(event.target)) {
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
    const added: string[] = [];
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
                  added.push(this.editing.addNode(node));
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

    if (added.length > 0) {
      this.cd.detectChanges();
    }
  }

  onBeforeUnload(event: BeforeUnloadEvent) {
    const { value } = this.projectManager.status;
    if (value !== null && value !== "saved") {
      event.preventDefault();
      event.returnValue = "";
    }
  }
}
