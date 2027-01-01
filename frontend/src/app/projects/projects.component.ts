import {
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  afterNextRender,
  inject,
  Injector,
  signal,
  viewChildren,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, ParamMap, Router, RouterLink } from "@angular/router";
import {
  TuiDialog,
  TuiDialogService,
  TuiButton,
  TuiIcon,
  TuiLink,
  TuiLoader,
  TuiNotification,
  TuiDropdown,
  TuiInput,
  TuiHint,
  TuiClose,
  TuiLabel,
} from "@taiga-ui/core";
import escape from "lodash/escape";
import isEqual from "lodash/isEqual";
import last from "lodash/last";
import uniq from "lodash/uniq";
import {
  debounceTime,
  delay,
  filter,
  finalize,
  map,
  type Subscription,
} from "rxjs";
import { DisplayError } from "src/models/errors";
import { Project, ProjectsFilter, accessOf } from "src/models/project";
import { ProjectRunsSummary, StatsPeriod } from "src/models/project-stats";
import { RunsBreakdown, runsBreakdown } from "./runs-breakdown";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { MenuCountsChangedSignal } from "src/models/signals/menu-counts";
import { SignalsService } from "src/services/signals.service";
import { ProjectExportService } from "src/services/project-export.service";
import { TeamsService } from "src/services/teams.service";
import { PERSONAL, teamChoices } from "src/utils/team-choices";
import { UI, UI_DELAY } from "src/consts/ui";
import { toInstance, toPlain } from "src/utils/models";
import { CursorPager } from "src/utils/cursor-pager";
import { confirmDelete } from "src/utils/confirm-delete";
import {
  Folder,
  FOLDER_SEPARATOR,
  FolderCount,
  buildFolders,
  findFolder,
  findFolderByPath,
  matchFolder,
  removeFromFolders,
} from "./folders";
import { ImportProjectComponent } from "./import/import-project.component";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import {
  TuiBadge,
  TuiButtonLoading,
  TuiChevron,
  TuiChip,
  TuiSelect,
  TuiSwitch,
} from "@taiga-ui/kit";
import { TagColorDirective } from "../../directives/tag-color.directive";
import { TagColorsComponent } from "../tag-colors/tag-colors.component";
import { TuiTable } from "@taiga-ui/addon-table";
import { ArchiveBadgeComponent } from "../archive-badge/archive-badge.component";
import { LockBadgeComponent } from "../lock-badge/lock-badge.component";
import { TeamBadgeComponent } from "../team-badge/team-badge.component";
import { NgTemplateOutlet, DecimalPipe, DatePipe } from "@angular/common";
import { LoadMoreComponent } from "../load-more/load-more.component";
import { UserNamePipe } from "../../pipes/user-name";
import { RunDurationPipe } from "src/pipes/run-duration";
import { CanPipe } from "src/pipes/can";
// the team filter's choice for projects of any Team and personal ones
const ALL_TEAMS = "\u0000all";
// the runs column covers the last 24 hour slots, the current one included
const STATS_PERIOD: StatsPeriod = "24h";
/**
 * How many Projects a page of the root list asks for. A page shorter than
 * this is the last one (ADR 0028).
 */
export const PAGE_SIZE = 20;

// the tags of a projects link, without blanks and repeats
function tagsOf(params: ParamMap): string[] {
  return uniq(params.getAll("tag").filter((t) => !!t));
}

@Component({
  selector: "app-projects",
  templateUrl: "./projects.component.html",
  styleUrls: ["./projects.component.scss"],
  imports: [
    RoutedDialogComponent,
    TuiButton,
    TuiButtonLoading,
    RouterLink,
    ReactiveFormsModule,
    TuiChevron,
    TuiChip,
    TagColorDirective,
    TuiIcon,
    TuiLink,
    LockBadgeComponent,
    ArchiveBadgeComponent,
    TeamBadgeComponent,
    TuiSwitch,
    TuiLabel,
    TuiBadge,
    TuiLoader,
    NgTemplateOutlet,
    DecimalPipe,
    DatePipe,
    UserNamePipe,
    RunDurationPipe,
    CanPipe,
    TuiNotification,
    TuiDropdown,
    TuiInput,
    TuiSelect,
    TuiTable,
    TuiHint,
    TuiClose,
    TagColorsComponent,
    TuiDialog,
    LoadMoreComponent,
  ],
})
export class ProjectsComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly http = inject(HttpService);
  private readonly signals = inject(SignalsService);
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);

  private readonly dialogs = inject(TuiDialogService);
  private readonly teamsService = inject(TeamsService);
  private readonly projectExport = inject(ProjectExportService);
  private readonly injector = inject(Injector);
  ui = UI;
  userRole = UserRole;
  readonly accessOf = accessOf;

  readonly error = signal<DisplayError | null>(null);
  readonly progress = {
    deleting: signal(false),
    renaming: signal(false),
    exportingAll: signal(false),
    /** The Project being exported from its row. */
    exporting: signal<string | null>(null),
  };

  readonly nameInputs = viewChildren<ElementRef<HTMLInputElement>>("nameInput");

  activate(modal: unknown) {
    if (modal instanceof ImportProjectComponent) {
      modal.imported.subscribe((project) =>
        this.projects.update((projects) => [project, ...projects]),
      );
    }
  }

  private tags$?: Subscription;
  private folders$?: Subscription;

  // the folders were read once: until then the page can't tell it is empty
  private readonly foldersLoaded = signal(false);
  /** The root list, read page by page; a page's stats follow it. */
  readonly pager = new CursorPager<Project>({
    limit: PAGE_SIZE,
    fetch: (cursor, limit) => {
      // outside a search the list holds only projects outside any folder
      const ungrouped = !this.searching;
      return this.http
        .get(
          "projects",
          toPlain(
            new ProjectsFilter({
              ...this.filters(),
              cursor,
              limit,
              ...(ungrouped ? { ungrouped } : {}),
            }),
          ),
        )
        .pipe(
          delay(UI_DELAY),
          map((arr) =>
            (arr as object[]).map((plain) => toInstance(plain, Project)),
          ),
        );
    },
    onPage: (projects) => this.loadStats(projects),
    onError: (err) => this.error.set(err),
  });
  readonly projects = this.pager.items;
  private readonly allTags = signal<string[]>([]);
  /** The tags of the Projects the user may open, for the colours dialog. */
  readonly availableTags = this.allTags.asReadonly();
  readonly tagColorsOpen = signal(false);
  readonly tagColorsLabel = "Tag colours";
  // the filter's chips: available tags plus selected ones no project has;
  // set on every change of the selected tags, so the chips follow them
  readonly filterTags = signal<string[]>([]);
  readonly allFolders = signal<Folder[]>([]);
  // runs of the last 24 hours; projects without runs have no entry
  readonly stats = signal(new Map<string, RunsBreakdown>());
  // the last stats request failed: the column header says so (#655)
  readonly statsUnavailable = signal(false);

  /** The team filter's choices: all, personal, then each of the user's Teams. */
  readonly teamFilters = signal<string[]>([]);
  private readonly teamNames = signal(new Map<string, string>());
  private texts = {
    allTeams: "All teams",
    personal: "Personal",
  };
  teamFilterLabel = (team: string) =>
    team === ALL_TEAMS
      ? this.texts.allTeams
      : team === PERSONAL
        ? this.texts.personal
        : (this.teamNames().get(team) ?? team);

  searchControl = this.fb.control<string>(null);
  tagsControl = this.fb.control<string[]>([]);
  teamControl = this.fb.control<string>(ALL_TEAMS);
  /** Shows Archived Projects too, which the list hides otherwise (ADR 0042). */
  archivedControl = this.fb.control(false, { nonNullable: true });
  form = this.fb.group({
    search: this.searchControl,
    tags: this.tagsControl,
    team: this.teamControl,
    archived: this.archivedControl,
  });

  // like a finder search: results come from every folder
  get searching(): boolean {
    return (
      !!this.searchControl.value?.trim() ||
      (this.tagsControl.value ?? []).length > 0 ||
      this.teamFiltered
    );
  }

  get teamFiltered(): boolean {
    return (this.teamControl.value ?? ALL_TEAMS) !== ALL_TEAMS;
  }

  get folderSearch(): string {
    return this.searchControl.value?.trim().toLowerCase() ?? "";
  }

  get folders(): Folder[] {
    return (this.tagsControl.value ?? []).length > 0 || this.teamFiltered
      ? []
      : this.visibleFolders(this.allFolders());
  }

  visibleFolders(folders: Folder[]): Folder[] {
    const search = this.folderSearch;
    return search ? folders.filter((f) => matchFolder(f, search)) : folders;
  }

  // a search unfolds the branches leading to matching folders
  showChildren(folder: Folder): boolean {
    return folder.expanded() || this.folderSearch.length > 0;
  }

  ngOnInit() {
    // a project page links here with ?tag=… to filter by it
    const tags = tagsOf(this.route.snapshot.queryParamMap);
    this.tagsControl.setValue(tags, { emitEvent: false });
    // and the list keeps showing Archived Projects after a reload
    this.archivedControl.setValue(
      this.route.snapshot.queryParamMap.get("archived") === "true",
      { emitEvent: false },
    );
    this.updateFilterTags();
    this.loadTags();
    this.loadTeams();
    // a project page links back with its folder to open
    this.loadFolders(this.route.snapshot.queryParamMap.get("folder"));
    this.pager.reload();

    this.searchControl.valueChanges
      .pipe(debounceTime(500))
      .subscribe(() => this.pager.reload());
    this.teamControl.valueChanges.subscribe(() => this.pager.reload());
    // folders and tags count the Projects the list shows
    this.archivedControl.valueChanges.subscribe((archived) => {
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { archived: archived ? true : null },
        queryParamsHandling: "merge",
        replaceUrl: true,
      });
      this.loadTags();
      this.loadFolders(null);
      this.pager.reload();
    });
    this.tagsControl.valueChanges.subscribe(() => {
      this.syncTagsToUrl();
      this.pager.reload();
    });
    // the page stays when a link opens it again with other tags
    this.route.queryParamMap
      .pipe(
        map(tagsOf),
        filter((tags) => !isEqual(tags, this.tagsControl.value)),
      )
      .subscribe((tags) => {
        this.tagsControl.setValue(tags, { emitEvent: false });
        this.updateFilterTags();
        this.pager.reload();
      });
    // and the switch follows a link that opens the page without `archived`
    this.route.queryParamMap
      .pipe(
        map((params) => params.get("archived") === "true"),
        filter((archived) => archived !== this.archivedControl.value),
      )
      .subscribe((archived) => this.archivedControl.setValue(archived));
  }

  // expands a folder by its stored group or, after a rename, by its path
  private loadFolders(expanded: string | null, path?: string) {
    this.folders$?.unsubscribe();
    this.folders$ = this.http
      .get("projects/groups/counts", this.archivedQuery())
      .pipe(
        map((arr) => arr as FolderCount[]),
        finalize(() => this.foldersLoaded.set(true)),
      )
      .subscribe({
        next: (counts) => {
          const folders = buildFolders(counts);
          this.allFolders.set(folders);
          if (expanded) {
            this.expandTo(findFolder(folders, expanded));
          } else if (path) {
            this.expandTo(findFolderByPath(folders, path));
          }
        },
        error: (err) => this.error.set(err),
      });
  }

  toggleFolder(folder: Folder) {
    folder.expanded.update((expanded) => !expanded);
    if (folder.expanded() && folder.more && folder.projects().length === 0) {
      this.loadFolder(folder);
    }
  }

  loadFolder(folder: Folder) {
    folder.loading$?.unsubscribe();
    folder.loading.set(true);

    const cursor = last(folder.projects())?.cursor;
    folder.loading$ = this.http
      .get(
        "projects",
        toPlain(
          new ProjectsFilter({
            group: folder.group,
            ...this.archivedParam(),
            ...(cursor ? { cursor } : {}),
          }),
        ),
      )
      .pipe(
        delay(UI_DELAY),
        finalize(() => folder.loading.set(false)),
        map((arr) =>
          (arr as object[]).map((plain) => toInstance(plain, Project)),
        ),
      )
      .subscribe({
        next: (projects) => {
          folder.projects.update((loaded) => [...loaded, ...projects]);
          this.loadStats(projects);
          // stop paging when the count went stale
          if (projects.length === 0) {
            folder.count.set(folder.projects().length);
          }
        },
        error: (err) => this.error.set(err),
      });
  }

  // shows a search result in place: drops the filters and opens its folder
  revealFolder(group: string) {
    // Archived Projects stay shown: the result may be one
    this.form.patchValue(
      { search: null, tags: [], team: ALL_TEAMS },
      { emitEvent: false },
    );
    this.syncTagsToUrl();
    this.pager.reload();
    this.expandTo(findFolder(this.allFolders(), group));
  }

  private expandTo(folder: Folder | undefined) {
    for (; folder; folder = folder.parent) {
      if (!folder.expanded()) {
        this.toggleFolder(folder);
      }
    }
  }

  startRename(folder: Folder) {
    folder.renaming.set(true);
    // the input shows once the view renders the folder as renaming
    afterNextRender(
      () => {
        const input = this.nameInputs().at(0)?.nativeElement;
        input?.focus();
        input?.select();
      },
      { injector: this.injector },
    );
  }

  cancelRename(folder: Folder) {
    if (!this.progress.renaming()) {
      folder.renaming.set(false);
    }
  }

  rename(folder: Folder, name: string) {
    name = name.trim();
    if (!name || name === folder.name) {
      this.cancelRename(folder);
      return;
    }

    const to = folder.parent
      ? `${folder.parent.path}${FOLDER_SEPARATOR}${name}`
      : name;
    this.progress.renaming.set(true);

    this.http
      .post("projects/groups/rename", { from: folder.path, to })
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.renaming.set(false);
          folder.renaming.set(false);
        }),
      )
      .subscribe({
        next: () => {
          this.loadFolders(null, folder.expanded() ? to : undefined);
          // search results show the group of every project
          if (this.searching) {
            this.pager.reload();
          }
        },
        error: (err) => this.error.set(err),
      });
  }

  // the filter shows only for a user in a Team (admins: when any exists)
  private loadTeams() {
    this.teamsService.list().subscribe({
      next: (teams) => {
        const choices = teamChoices(teams);
        this.teamNames.set(
          new Map(choices.map(({ value, name }) => [value, name])),
        );
        this.teamFilters.set(
          teams.length > 0
            ? [ALL_TEAMS, ...choices.map(({ value }) => value)]
            : [],
        );
      },
      error: (err) => this.error.set(err),
    });
  }

  private loadTags() {
    // a request for the other state of "Show archived" must not answer last
    this.tags$?.unsubscribe();
    this.tags$ = this.http
      .get("projects/tags/available", this.archivedQuery())
      .pipe(map((arr) => arr as string[]))
      .subscribe({
        next: (tags) => {
          this.allTags.set(tags);
          this.updateFilterTags();
        },
        error: (err) => this.error.set(err),
      });
  }

  // a tag from a link may belong to no project any more: it stays listed,
  // so the filter shows why the list is empty and can clear it
  private updateFilterTags() {
    const all = this.allTags();
    const missing = (this.tagsControl.value ?? []).filter(
      (t) => !all.includes(t),
    );
    this.filterTags.set([...all, ...missing]);
  }

  // keeps the selected tags in the URL, so reload and shared links keep them
  private syncTagsToUrl() {
    this.updateFilterTags();
    const tags = this.tagsControl.value ?? [];
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tag: tags.length > 0 ? tags : null },
      queryParamsHandling: "merge",
      replaceUrl: true,
    });
  }

  isTagSelected(tag: string): boolean {
    return (this.tagsControl.value ?? []).includes(tag);
  }

  toggleTag(tag: string) {
    const tags = this.tagsControl.value ?? [];
    this.tagsControl.setValue(
      tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag],
    );
  }

  /** `archived` for a filter while Archived Projects are shown. */
  private archivedParam(): { archived?: boolean } {
    return this.archivedControl.value ? { archived: true } : {};
  }

  /** The same as a query of a request that takes no other filter. */
  private archivedQuery(): { archived?: string } {
    return this.archivedControl.value ? { archived: "true" } : {};
  }

  /**
   * The list's filters: search, tags, team and whether Archived Projects
   * show. Exporting reads every Project
   * they match, inside folders too; the list itself adds `ungrouped`.
   */
  private filters(): ProjectsFilter {
    const search = this.searchControl.value?.trim();
    const tags = this.tagsControl.value ?? [];
    const team = this.teamControl.value ?? ALL_TEAMS;
    return new ProjectsFilter({
      ...(search ? { search } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(team !== ALL_TEAMS
        ? { team: team === PERSONAL ? "personal" : team }
        : {}),
      ...this.archivedParam(),
    });
  }

  // stats are a hint: a failure leaves the cells empty and marks the column
  // header instead of showing an error; the HTTP service logs it
  private loadStats(projects: Project[]) {
    const ids = projects.map(({ _id }) => _id);
    if (ids.length === 0) {
      return;
    }

    this.http
      .get("projects/stats", {
        projects: ids,
        period: STATS_PERIOD,
      } as unknown as {
        [key: string]: string;
      })
      .pipe(
        map((arr) =>
          (arr as object[]).map((plain) =>
            toInstance(plain, ProjectRunsSummary),
          ),
        ),
      )
      .subscribe({
        next: (stats) => {
          this.statsUnavailable.set(false);
          this.stats.update((known) => {
            const updated = new Map(known);
            for (const summary of stats) {
              updated.set(summary.project, runsBreakdown(summary));
            }
            return updated;
          });
        },
        error: () => this.statsUnavailable.set(true),
      });
  }

  /**
   * Nothing to list: loading has finished and did not fail, the root list is
   * empty and no folder is shown. The message depends on `searching`.
   */
  get empty(): boolean {
    return (
      !this.pager.loading() &&
      this.foldersLoaded() &&
      !this.pager.failed() &&
      this.projects().length === 0 &&
      this.folders.length === 0
    );
  }

  /**
   * Nothing the filters match: a search lists every matching Project, folders
   * included; otherwise the list holds those outside folders, beside the folders.
   */
  nothingToExport(): boolean {
    return (
      this.projects().length === 0 &&
      (this.searching || this.allFolders().length === 0)
    );
  }

  exportAll() {
    this.progress.exportingAll.set(true);
    this.projectExport
      .exportProjects(this.filters())
      .pipe(finalize(() => this.progress.exportingAll.set(false)))
      .subscribe({ error: (err) => this.error.set(err) });
  }

  exportProject({ _id }: Project) {
    this.progress.exporting.set(_id);
    this.projectExport
      .exportProject(_id)
      .pipe(finalize(() => this.progress.exporting.set(null)))
      .subscribe({ error: (err) => this.error.set(err) });
  }

  confirmRemove(project: Project) {
    const title = escape(project.title);
    confirmDelete(
      this.dialogs,
      "Delete project?",
      `Project «${title}» will be deleted. This can't be undone.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.remove(project));
  }

  remove({ _id }: Project) {
    this.progress.deleting.set(true);

    this.http
      .delete(`projects/${_id}`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.deleting.set(false)),
      )
      .subscribe({
        next: () => {
          this.signals.emit(new MenuCountsChangedSignal());
          this.projects.update((projects) =>
            projects.filter((p) => p._id !== _id),
          );
          this.allFolders.update((folders) => removeFromFolders(folders, _id));
        },
        error: (err) => this.error.set(err),
      });
  }
}
