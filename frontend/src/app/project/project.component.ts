import {
  Component,
  OnInit,
  TemplateRef,
  DestroyRef,
  inject,
  signal,
  viewChild,
  input,
  computed,
  linkedSignal,
} from "@angular/core";
import {
  rxResource,
  takeUntilDestroyed,
  toSignal,
} from "@angular/core/rxjs-interop";
import { routeStream } from "src/app/utils/route";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, RouterLink, RouterOutlet } from "@angular/router";
import assign from "lodash/assign";
import { debounceTime, filter, finalize, map, scan } from "rxjs";
import { PipelineNodeUpdates } from "src/models/node";
import { HttpService } from "src/services/http.service";
import { getDeclaredVariables } from "src/utils/pipeline";
import { toInstance } from "src/utils/models";
import { EditPipelineVisualComponent } from "src/app/edit-pipeline-visual/edit-pipeline-visual.component";
import { AppConfig } from "src/models/app-config";
import { DisplayError } from "src/models/errors";
import { Pipeline } from "src/models/pipeline";
import {
  Project,
  ProjectArchive,
  ProjectLock,
  accessOf,
} from "src/models/project";
import { ProjectRunsSummary } from "src/models/project-stats";
import { isStaleRevision, ProjectManager } from "src/services/project.manager";
import { ProjectSuggestionsStore } from "src/services/project-suggestions-store";
import { TopbarService } from "src/services/topbar.service";
import {
  BreadcrumbsComponent,
  projectCrumbs,
} from "../breadcrumbs/breadcrumbs.component";
import { RELOAD_PAGE } from "src/providers/navigate";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import {
  TuiButton,
  TuiDataList,
  TuiDialog,
  TuiDropdown,
  TuiIcon,
  TuiNotification,
} from "@taiga-ui/core";
import { TuiBadge, TuiButtonLoading, TuiInputInline } from "@taiga-ui/kit";
import {
  SectionTab,
  SectionTabsComponent,
} from "../section-tabs/section-tabs.component";
import { TeamBadgeComponent } from "../team-badge/team-badge.component";
import {
  ARCHIVED_EFFECT,
  ArchiveBadgeComponent,
} from "../archive-badge/archive-badge.component";
import { LockBadgeComponent } from "../lock-badge/lock-badge.component";
import { ProjectSettingsComponent } from "../project-settings/project-settings.component";
import { AsyncPipe, DatePipe, KeyValuePipe } from "@angular/common";
import { UserNamePipe } from "src/pipes/user-name";
import { LengthPipe } from "src/pipes/length.pipe";
import { IsPipe } from "src/pipes/is";
import { ProjectExportService } from "src/services/project-export.service";
import { ProjectErrorsFeed } from "src/services/project-errors-feed";
import { ProjectSettingsDialog } from "src/services/project-settings-dialog";

/** A tab whose link closes the canvas's drawers. */
function section(id: string, label: string, icon: string): SectionTab {
  const outlets: Record<string, string[] | null> = {
    primary: [id],
    left: null,
    right: null,
  };
  return { id, label, icon, link: [{ outlets }] };
}

function neutralBadge(count: number): SectionTab["badge"] {
  return count > 0 ? { count, appearance: "neutral" } : undefined;
}

@Component({
  selector: "app-project",
  templateUrl: "./project.component.html",
  styleUrls: ["./project.component.scss"],
  // shared with the Errors and Suggestions tabs, which show what the badges
  // count, and with the Stats tab, which opens the settings
  providers: [
    ProjectErrorsFeed,
    ProjectSuggestionsStore,
    ProjectSettingsDialog,
  ],
  imports: [
    ErrorDialogComponent,
    TuiDialog,
    TuiButton,
    TuiButtonLoading,
    RouterLink,
    ReactiveFormsModule,
    TuiInputInline,
    TeamBadgeComponent,
    LockBadgeComponent,
    SectionTabsComponent,
    TuiBadge,
    ProjectSettingsComponent,
    RouterOutlet,
    AsyncPipe,
    DatePipe,
    UserNamePipe,
    ArchiveBadgeComponent,
    TuiNotification,
    KeyValuePipe,
    LengthPipe,
    IsPipe,
    TuiDataList,
    TuiDropdown,
    TuiIcon,
    BreadcrumbsComponent,
  ],
})
export class ProjectComponent implements OnInit {
  public readonly projectManager = inject(ProjectManager);
  public readonly config = inject(AppConfig);
  private readonly fb = inject(FormBuilder);

  // route params and resolved data (#712)
  protected readonly routedProject = input.required<Project>({
    alias: "project",
  });
  /** The routed data as a stream, like `ActivatedRoute.data`. */
  private readonly routeData = routeStream(
    computed(() => ({ project: this.routedProject() })),
  );

  private readonly destroyRef = inject(DestroyRef);
  private readonly http = inject(HttpService);

  readonly archivedEffect = ARCHIVED_EFFECT;
  readonly unarchiving = signal(false);
  private readonly topbar = inject(TopbarService);
  private readonly reloadPage = inject(RELOAD_PAGE);

  /** Breadcrumbs, section tabs and save status, shown in the app top bar. */
  readonly topbarRef = viewChild.required<TemplateRef<unknown>>("topbar");

  private readonly projectExport = inject(ProjectExportService);
  /** Whether the project's file is being downloaded. */
  readonly exporting = signal(false);

  /** Whether the menu beside the project's name is open. */
  readonly menuOpen = signal(false);
  /** Whether the project settings dialog is open. */
  readonly settingsOpen = inject(ProjectSettingsDialog).open;
  editPipelineVisualComponent = EditPipelineVisualComponent;

  /** A failed save, until the user closes it; a stale save opens the dialog. */
  readonly error = linkedSignal<Error | null, DisplayError | null>({
    source: this.projectManager.error,
    computation: (error, previous) =>
      isStaleRevision(error)
        ? (previous?.value ?? null)
        : (error as DisplayError | null),
  });
  /** Someone else saved the project first: it has to be reloaded. */
  readonly staleOpen = linkedSignal<Error | null, boolean>({
    source: this.projectManager.error,
    computation: (error, previous) =>
      isStaleRevision(error) || (previous?.value ?? false),
  });

  /**
   * The routed Project. The tabs edit it in place (it is the model the
   * ProjectManager saves), so the signal never compares equal: it is set
   * again after each change it has to show (`projectManager.updates`, the
   * settings), and its readers update.
   */
  readonly project = signal<Project>(null!, { equal: () => false });

  /** How many environment variables the Pipeline's nodes read. */
  readonly variableCount = computed(() => {
    const pipeline = this.project()?.pipeline;
    return pipeline ? getDeclaredVariables(pipeline).size : 0;
  });

  private readonly projectId = computed(() => this.project()?._id);
  /** Counts the saves: the catalog may have newer versions of new nodes. */
  private readonly saves = toSignal(
    this.projectManager.statusChanges.pipe(
      filter((status) => status === "saved"),
      scan((count) => count + 1, 0),
    ),
    { initialValue: 0 },
  );
  private readonly nodeUpdates = rxResource({
    params: () => {
      const id = this.projectId();
      return id ? { id, saves: this.saves() } : undefined;
    },
    stream: ({ params: { id } }) =>
      this.http
        .get(`projects/${id}/check-node-updates`)
        .pipe(
          map((json) =>
            json ? toInstance(json as object, PipelineNodeUpdates) : null,
          ),
        ),
  });
  /** How many of the Pipeline's nodes have a newer version in the catalog. */
  readonly nodeUpdateCount = computed(() =>
    this.nodeUpdates.hasValue()
      ? (this.nodeUpdates.value()?.updates?.size ?? 0)
      : 0,
  );

  private readonly suggestions = inject(ProjectSuggestionsStore);
  /** How many of the Pipeline's nodes would fit another execution type. */
  readonly suggestionCount = this.suggestions.count;

  private readonly errorsFeed = inject(ProjectErrorsFeed);
  private readonly todayStats = rxResource({
    params: () => {
      const id = this.projectId();
      return id ? { id, version: this.errorsFeed.version() } : undefined;
    },
    stream: ({ params: { id } }) =>
      this.http
        .get("projects/stats", { projects: [id], period: "24h" })
        .pipe(
          map((json) =>
            (json as object[]).map((s) => toInstance(s, ProjectRunsSummary)),
          ),
        ),
  });
  /** The Project's failed Launches in the last 24 hours, for the Errors tab. */
  readonly failedToday = computed(() =>
    this.todayStats.hasValue()
      ? (this.todayStats.value().find((s) => s.project === this.projectId())
          ?.failed ?? 0)
      : 0,
  );

  /** What the user may do with the project (ADR 0030). */
  readonly access = computed(() => accessOf(this.project()));
  /** The top bar's trail up to the Project's name. */
  readonly crumbs = computed(() => projectCrumbs(this.project()?.group));

  /**
   * Read through the project: the YAML tab replaces its Pipeline in place,
   * which a `computed` would not see.
   */
  get pipeline(): Pipeline {
    return this.project().pipeline;
  }

  readonly child = signal<unknown>(null);
  /** The open section: the first segment of its route, "" on the canvas. */
  readonly section = signal<string | null>(null);

  /** The section tabs; the last ones collapse first when the bar is narrow. */
  readonly sections = computed<SectionTab[]>(() => {
    const variables = this.variableCount();
    const failed = this.failedToday();
    const updates = this.nodeUpdateCount();
    const suggestions = this.suggestionCount();
    return [
      {
        id: "",
        label: "Canvas",
        icon: "@tui.workflow",
        link: ["./"],
      },
      section("launches", "Launches", "@tui.play"),
      {
        ...section("errors", "Errors", "@tui.circle-alert"),
        badge:
          failed > 0
            ? {
                count: failed,
                appearance: "negative",
                label: `${failed} failed launches in the last 24 hours`,
              }
            : undefined,
      },
      section("deploy", "Deploy", "@tui.cloud-upload"),
      section("tests", "Tests", "@tui.flask-conical"),
      {
        ...section("environment", "Environment", "@tui.key-round"),
        badge: neutralBadge(variables),
      },
      section("stats", "Stats", "@tui.chart-column"),
      section("yaml", "YAML", "@tui.braces"),
      section("artefacts", "Artefacts", "@tui.archive"),
      section("assets", "Assets", "@tui.image"),
      section("design", "Design", "@tui.palette"),
      ...(suggestions > 0
        ? [
            {
              ...section("suggestions", "Suggestions", "@tui.lightbulb"),
              badge: neutralBadge(suggestions),
            },
          ]
        : []),
      ...(updates > 0
        ? [
            {
              ...section("node-updates", "Updates", "@tui.download"),
              badge: neutralBadge(updates),
            },
          ]
        : []),
    ];
  });

  readonly status = this.projectManager.status;
  /** The last save failed because another project has the pipeline's name. */
  readonly titleTaken = this.projectManager.titleTaken;

  readonly saveStatuses = {
    dirty: {
      label: "Unsaved changes",
      icon: "@tui.cloud",
      appearance: "warning",
    },
    saving: {
      label: "Saving…",
      icon: "@tui.cloud-upload",
      appearance: "neutral",
    },
    saved: {
      label: "Saved",
      icon: "@tui.cloud-check",
      appearance: "positive",
    },
    error: {
      label: "Save failed",
      icon: "@tui.cloud-alert",
      appearance: "negative",
    },
  };

  form = this.fb.group({
    name: this.fb.control<string>(null, [Validators.required]),
  });

  /** Downloads the saved project as a file Pipeline Import reads back. */
  exportProject() {
    this.exporting.set(true);
    this.projectExport
      .exportProject(this.project()._id)
      .pipe(finalize(() => this.exporting.set(false)))
      .subscribe({ error: (err) => this.error.set(err) });
  }

  ngOnInit() {
    const topbar = this.topbarRef();
    this.topbar.set(topbar);
    this.destroyRef.onDestroy(() => this.topbar.clear(topbar));
    this.routeData
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ project }) => {
        this.project.set(project);
        this.suggestions.project.set(project._id);
        this.build();
      });

    this.projectManager.updates
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        // the name may have changed elsewhere (YAML or Design tab); a name
        // still being typed here is kept
        this.project.set(this.project());
        if (!this.form.controls.name.dirty) {
          this.build();
        }
      });

    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(300))
      .subscribe(({ name }) => {
        if (this.form.valid && name !== this.pipeline.name) {
          assign(this.pipeline, { name });
          this.projectManager.markDirty();
        }
        this.form.controls.name.markAsPristine();
      });
  }

  /** Drops the unsaved edits and loads the project's latest version. */
  reload() {
    this.projectManager.discard();
    this.reloadPage();
  }

  build() {
    // a viewer of the project's Team doesn't rename it (ADR 0030)
    if (accessOf(this.project()).edit) {
      this.form.controls.name.enable({ emitEvent: false });
    } else {
      this.form.controls.name.disable({ emitEvent: false });
    }
    const { name } = this.pipeline;
    this.form.patchValue({ name }, { emitEvent: false });
  }

  updated(project: Project) {
    this.project.update((current) => assign(current, project));
  }

  /** The Project was archived or unarchived (ADR 0042). */
  archiveChanged(archive: ProjectArchive | null) {
    this.project.update((project) => assign(project, { archive }));
    // the tabs hold the same Project: the Deploy tab shows or hides what
    // goes live
    this.projectManager.refresh();
  }

  /** Unarchives the Project from its banner; its Deploys answer again. */
  unarchive() {
    const { _id } = this.project();
    // the page may show another Project by the time the answer comes
    const still = () => this.project()?._id === _id;
    this.unarchiving.set(true);
    this.http
      .delete(`projects/${_id}/archive`)
      .pipe(finalize(() => this.unarchiving.set(false)))
      .subscribe({
        next: () => still() && this.archiveChanged(null),
        error: (err) => still() && this.error.set(err),
      });
  }

  /** An admin locked or unlocked the Project from its settings. */
  lockChanged(lock: ProjectLock | null) {
    this.project.update((project) => assign(project, { lock }));
  }

  settingsUpdated(project: Project) {
    this.updated(project);
    // the tabs hold the same Project: the Stats tab judges by its SLA
    this.projectManager.refresh();
    this.settingsOpen.set(false);
  }

  /**
   * Marks the open section by its route rather than its link, which the
   * canvas's drawers (more outlets) and collapsed tabs don't match.
   */
  activate(child: unknown, { snapshot }: ActivatedRoute) {
    this.child.set(child);
    this.section.set(snapshot.routeConfig.path.split("/")[0]);
  }
}
