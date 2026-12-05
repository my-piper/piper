import {
  Component,
  Inject,
  OnDestroy,
  OnInit,
  TemplateRef,
  DestroyRef,
  computed,
  inject,
  signal,
  viewChild,
  input,
} from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import { routeStream } from "src/app/utils/route";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import { RouterLink, RouterLinkActive, RouterOutlet } from "@angular/router";
import assign from "lodash/assign";
import { debounceTime } from "rxjs";
import { EditPipelineVisualComponent } from "src/app/edit-pipeline-visual/edit-pipeline-visual.component";
import { AppConfig } from "src/models/app-config";
import { ConflictError, DisplayError } from "src/models/errors";
import { Pipeline } from "src/models/pipeline";
import { Project, ProjectLock } from "src/models/project";
import { isStaleRevision, ProjectManager } from "src/services/project.manager";
import { TopbarService } from "src/services/topbar.service";
import { Languages } from "src/enums/languages";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { RELOAD_PAGE } from "src/providers/navigate";
import { getLabel } from "src/utils/i18n";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { TuiDialog, TuiButton, TuiIcon } from "@taiga-ui/core";
import { TuiInputInline, TuiBadge, TuiTabs } from "@taiga-ui/kit";
import { TeamBadgeComponent } from "../team-badge/team-badge.component";
import { LockBadgeComponent } from "../lock-badge/lock-badge.component";
import { ProjectSettingsComponent } from "../project-settings/project-settings.component";
import { AsyncPipe, KeyValuePipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { LengthPipe } from "src/pipes/length.pipe";
import { IsPipe } from "src/pipes/is";
import { PipelineNodeUpdatesPipe } from "src/pipes/pipeline-node-updates";
import { DeclaredVariablesPipe } from "src/pipes/declared-variables";

@Component({
  selector: "app-project",
  templateUrl: "./project.component.html",
  styleUrls: ["./project.component.scss"],
  imports: [
    ErrorDialogComponent,
    TuiDialog,
    TuiButton,
    RouterLink,
    TuiIcon,
    ReactiveFormsModule,
    TuiInputInline,
    TeamBadgeComponent,
    LockBadgeComponent,
    RouterLinkActive,
    TuiBadge,
    ProjectSettingsComponent,
    RouterOutlet,
    AsyncPipe,
    KeyValuePipe,
    I18nPipe,
    LengthPipe,
    IsPipe,
    PipelineNodeUpdatesPipe,
    DeclaredVariablesPipe,
    TuiTabs,
  ],
})
export class ProjectComponent implements OnInit, OnDestroy {
  // route params and resolved data (#712)
  protected readonly routedProject = input.required<Project>({
    alias: "project",
  });
  /** The routed data as a stream, like `ActivatedRoute.data`. */
  private readonly routeData = routeStream(
    computed(() => ({ project: this.routedProject() })),
  );

  private readonly destroyRef = inject(DestroyRef);
  private readonly topbar = inject(TopbarService);
  private readonly reloadPage = inject(RELOAD_PAGE);

  /** Breadcrumbs, section tabs and save status, shown in the app top bar. */
  readonly topbarRef = viewChild.required<TemplateRef<unknown>>("topbar");

  /** Whether the project settings dialog is open. */
  readonly settingsOpen = signal(false);
  editPipelineVisualComponent = EditPipelineVisualComponent;

  readonly error = signal<DisplayError | null>(null);
  /** Someone else saved the project first: it has to be reloaded. */
  readonly staleOpen = signal(false);

  /**
   * The routed Project. The tabs edit it in place (it is the model the
   * ProjectManager saves), so the signal never compares equal: it is set
   * again after each change it has to show (`projectManager.updates`, the
   * settings), and its readers update.
   */
  readonly project = signal<Project>(null!, { equal: () => false });

  /**
   * Read through the project: the YAML tab replaces its Pipeline in place,
   * which a `computed` would not see.
   */
  get pipeline(): Pipeline {
    return this.project().pipeline;
  }

  readonly child = signal<unknown>(null);
  /** Index of the active section tab; Canvas is the first. */
  readonly activeTab = signal(0);

  readonly status = toSignal(this.projectManager.status, {
    requireSync: true,
  });
  private readonly saveError = toSignal(this.projectManager.error, {
    requireSync: true,
  });
  /** The last save failed because another project has the pipeline's name. */
  readonly titleTaken = computed(
    () =>
      this.status() === "error" && this.saveError() instanceof ConflictError,
  );

  readonly saveStatuses = {
    dirty: {
      label: $localize`:@@message.project_unsaved_changes:Unsaved changes`,
      icon: "@tui.cloud",
      appearance: "warning",
    },
    saving: {
      label: $localize`:@@message.project_saving:Saving…`,
      icon: "@tui.cloud-upload",
      appearance: "neutral",
    },
    saved: {
      label: $localize`:@@message.project_saved:Saved`,
      icon: "@tui.cloud-check",
      appearance: "positive",
    },
    error: {
      label: $localize`:@@message.project_save_failed:Save failed`,
      icon: "@tui.cloud-alert",
      appearance: "negative",
    },
  };

  form = this.fb.group({
    name: this.fb.control<string>(null, [Validators.required]),
  });

  constructor(
    @Inject(CURRENT_LANGUAGE) public language: Languages,
    public projectManager: ProjectManager,
    public config: AppConfig,
    private fb: FormBuilder,
  ) {}

  ngOnInit() {
    this.topbar.set(this.topbarRef());
    this.routeData
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ project }) => {
        this.project.set(project);
        this.build();
      });

    this.projectManager.error
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((error) => {
        if (isStaleRevision(error)) {
          this.staleOpen.set(true);
        } else {
          this.error.set(error);
        }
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
        if (
          this.form.valid &&
          name !== getLabel(this.pipeline.name, this.language)
        ) {
          assign(this.pipeline, { name });
          this.projectManager.markDirty();
        }
        this.form.controls.name.markAsPristine();
      });
  }

  ngOnDestroy() {
    this.topbar.clear(this.topbarRef());
  }

  /** Drops the unsaved edits and loads the project's latest version. */
  reload() {
    this.projectManager.discard();
    this.reloadPage();
  }

  build() {
    const { name } = this.pipeline;
    this.form.patchValue(
      { name: getLabel(name, this.language) },
      { emitEvent: false },
    );
  }

  updated(project: Project) {
    this.project.update((current) => assign(current, project));
  }

  /** An admin locked or unlocked the Project from its settings. */
  lockChanged(lock: ProjectLock | null) {
    this.project.update((project) => assign(project, { lock }));
  }

  settingsUpdated(project: Project) {
    this.updated(project);
    this.settingsOpen.set(false);
  }

  /**
   * The canvas owns no route of its own beyond the project root (drawers add
   * outlets to it), so its tab is selected from the routed child instead of
   * RouterLinkActive.
   */
  activate(child: unknown) {
    this.child.set(child);
    if (child instanceof EditPipelineVisualComponent) {
      this.activeTab.set(0);
    }
  }
}
