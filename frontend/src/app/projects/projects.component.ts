import {
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  QueryList,
  ViewChildren,
  ChangeDetectionStrategy,
  inject,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder } from "@angular/forms";
import { ActivatedRoute, ParamMap, Router } from "@angular/router";
import { TuiDialogService } from "@taiga-ui/core";
import escape from "lodash/escape";
import isEqual from "lodash/isEqual";
import last from "lodash/last";
import uniq from "lodash/uniq";
import { Subscription, debounceTime, delay, filter, finalize, map } from "rxjs";
import { DisplayError } from "src/models/errors";
import { Project, ProjectsFilter } from "src/models/project";
import { ProjectRunsSummary } from "src/models/project-stats";
import { RunsBreakdown, runsBreakdown } from "./runs-breakdown";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { TeamsService } from "src/services/teams.service";
import { PERSONAL, teamChoices } from "src/utils/team-choices";
import { UI, UI_DELAY } from "src/consts/ui";
import { toInstance, toPlain } from "src/utils/models";
import { confirmDelete } from "src/utils/confirm-delete";
import { getLabel } from "src/utils/i18n";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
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
// the team filter's choice for projects of any Team and personal ones
const ALL_TEAMS = "\u0000all";
// the runs column covers the backend's default period
const STATS_DAYS = 30;

// the tags of a projects link, without blanks and repeats
function tagsOf(params: ParamMap): string[] {
  return uniq(params.getAll("tag").filter((t) => !!t));
}

@Component({
  selector: "app-projects",
  templateUrl: "./projects.component.html",
  styleUrls: ["./projects.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
})
export class ProjectsComponent implements OnInit {
  private readonly dialogs = inject(TuiDialogService);
  private readonly language = inject(CURRENT_LANGUAGE);
  private readonly teamsService = inject(TeamsService);
  ui = UI;
  userRole = UserRole;

  error!: DisplayError;
  progress = {
    loading: false,
    deleting: false,
    renaming: false,
  };

  // the project whose row menu is open

  @ViewChildren("nameInput")
  nameInputs!: QueryList<ElementRef<HTMLInputElement>>;

  activate(modal: unknown) {
    if (modal instanceof ImportProjectComponent) {
      modal.imported.subscribe((project) => {
        this.projects.unshift(project);
        this.cd.detectChanges();
      });
    }
  }

  chunk: Project[] = [];
  projects: Project[] = [];
  allTags: string[] = [];
  // the filter's chips: available tags plus selected ones no project has
  filterTags: string[] = [];
  allFolders: Folder[] = [];
  // runs of the last 30 days; projects without runs have no entry
  stats = new Map<string, RunsBreakdown>();
  // the last stats request failed: the column header says so (#655)
  statsUnavailable = false;

  /** The team filter's choices: all, personal, then each of the user's Teams. */
  teamFilters: string[] = [];
  private teamNames = new Map<string, string>();
  private texts = {
    allTeams: $localize`:@@label.all_teams:All teams`,
    personal: $localize`:@@label.personal:Personal`,
  };
  teamFilterLabel = (team: string) =>
    team === ALL_TEAMS
      ? this.texts.allTeams
      : team === PERSONAL
        ? this.texts.personal
        : (this.teamNames.get(team) ?? team);

  searchControl = this.fb.control<string>(null);
  tagsControl = this.fb.control<string[]>([]);
  teamControl = this.fb.control<string>(ALL_TEAMS);
  form = this.fb.group({
    search: this.searchControl,
    tags: this.tagsControl,
    team: this.teamControl,
  });

  private loading$!: Subscription;

  constructor(
    private router: Router,
    private http: HttpService,
    private route: ActivatedRoute,
    private cd: ChangeDetectorRef,
    private fb: FormBuilder,
    private destroyRef: DestroyRef,
  ) {}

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
      : this.visibleFolders(this.allFolders);
  }

  visibleFolders(folders: Folder[]): Folder[] {
    const search = this.folderSearch;
    return search ? folders.filter((f) => matchFolder(f, search)) : folders;
  }

  // a search unfolds the branches leading to matching folders
  showChildren(folder: Folder): boolean {
    return folder.expanded || this.folderSearch.length > 0;
  }

  ngOnInit() {
    // a project page links here with ?tag=… to filter by it
    const tags = tagsOf(this.route.snapshot.queryParamMap);
    this.tagsControl.setValue(tags, { emitEvent: false });
    this.updateFilterTags();
    this.loadTags();
    this.loadTeams();
    // a project page links back with its folder to open
    this.loadFolders(this.route.snapshot.queryParamMap.get("folder"));
    this.load();

    this.searchControl.valueChanges
      .pipe(debounceTime(500))
      .subscribe(() => this.load());
    this.teamControl.valueChanges.subscribe(() => this.load());
    this.tagsControl.valueChanges.subscribe(() => {
      this.syncTagsToUrl();
      this.load();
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
        this.load();
      });
  }

  // expands a folder by its stored group or, after a rename, by its path
  private loadFolders(expanded: string | null, path?: string) {
    this.http
      .get("projects/groups/counts")
      .pipe(map((arr) => arr as FolderCount[]))
      .subscribe({
        next: (counts) => {
          this.allFolders = buildFolders(counts);
          if (expanded) {
            this.expandTo(findFolder(this.allFolders, expanded));
          } else if (path) {
            this.expandTo(findFolderByPath(this.allFolders, path));
          }
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }

  toggleFolder(folder: Folder) {
    folder.expanded = !folder.expanded;
    if (folder.expanded && folder.more && folder.projects.length === 0) {
      this.loadFolder(folder);
    }
    this.cd.detectChanges();
  }

  loadFolder(folder: Folder) {
    folder.loading$?.unsubscribe();
    folder.loading = true;
    this.cd.detectChanges();

    const cursor = last(folder.projects)?.cursor;
    folder.loading$ = this.http
      .get(
        "projects",
        toPlain(
          new ProjectsFilter({
            group: folder.group,
            ...(cursor ? { cursor } : {}),
          }),
        ),
      )
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          folder.loading = false;
          this.cd.detectChanges();
        }),
        map((arr) =>
          (arr as object[]).map((plain) => toInstance(plain, Project)),
        ),
      )
      .subscribe({
        next: (projects) => {
          folder.projects.push(...projects);
          this.loadStats(projects);
          // stop paging when the count went stale
          if (projects.length === 0) {
            folder.count = folder.projects.length;
          }
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }

  // shows a search result in place: drops the filters and opens its folder
  revealFolder(group: string) {
    this.form.setValue(
      { search: null, tags: [], team: ALL_TEAMS },
      { emitEvent: false },
    );
    this.syncTagsToUrl();
    this.load();
    this.expandTo(findFolder(this.allFolders, group));
  }

  private expandTo(folder: Folder | undefined) {
    for (; folder; folder = folder.parent) {
      if (!folder.expanded) {
        this.toggleFolder(folder);
      }
    }
  }

  startRename(folder: Folder) {
    folder.renaming = true;
    this.cd.detectChanges();
    const input = this.nameInputs.first?.nativeElement;
    input?.focus();
    input?.select();
  }

  cancelRename(folder: Folder) {
    if (!this.progress.renaming) {
      folder.renaming = false;
      this.cd.detectChanges();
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
    this.progress.renaming = true;
    this.cd.detectChanges();

    this.http
      .post("projects/groups/rename", { from: folder.path, to })
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.renaming = false;
          folder.renaming = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: () => {
          this.loadFolders(null, folder.expanded ? to : undefined);
          // search results show the group of every project
          if (this.searching) {
            this.load();
          }
        },
        error: (err) => (this.error = err),
      });
  }

  // the filter shows only for a user in a Team (admins: when any exists)
  private loadTeams() {
    this.teamsService.list().subscribe({
      next: (teams) => {
        const choices = teamChoices(teams);
        this.teamNames = new Map(
          choices.map(({ value, name }) => [value, name]),
        );
        this.teamFilters =
          teams.length > 0
            ? [ALL_TEAMS, ...choices.map(({ value }) => value)]
            : [];
        this.cd.detectChanges();
      },
      error: (err) => (this.error = err),
    });
  }

  private loadTags() {
    this.http
      .get("projects/tags/available")
      .pipe(map((arr) => arr as string[]))
      .subscribe({
        next: (tags) => {
          this.allTags = tags;
          this.updateFilterTags();
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }

  // a tag from a link may belong to no project any more: it stays listed,
  // so the filter shows why the list is empty and can clear it
  private updateFilterTags() {
    const missing = (this.tagsControl.value ?? []).filter(
      (t) => !this.allTags.includes(t),
    );
    this.filterTags = [...this.allTags, ...missing];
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

  private async load(cursor?: string) {
    this.loading$?.unsubscribe();
    this.progress.loading = true;
    this.cd.detectChanges();

    const search = this.searchControl.value?.trim();
    const tags = this.tagsControl.value ?? [];
    const team = this.teamControl.value ?? ALL_TEAMS;
    // outside a search the list holds only projects outside any folder
    const ungrouped = !this.searching;
    this.loading$ = this.http
      .get(
        "projects",
        toPlain(
          new ProjectsFilter({
            cursor,
            ...(search ? { search } : {}),
            ...(tags.length > 0 ? { tags } : {}),
            ...(team !== ALL_TEAMS
              ? { team: team === PERSONAL ? "personal" : team }
              : {}),
            ...(ungrouped ? { ungrouped } : {}),
          }),
        ),
      )
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.loading = false;
          this.cd.detectChanges();
        }),
        map((arr) =>
          (arr as object[]).map((plain) => toInstance(plain, Project)),
        ),
      )
      .subscribe({
        next: (projects) => {
          if (!cursor) {
            this.projects = [];
          }
          this.chunk = projects;
          this.projects.push(...projects);
          this.loadStats(projects);
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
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
      .get("projects/stats", { projects: ids } as unknown as {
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
          this.statsUnavailable = false;
          for (const summary of stats) {
            this.stats.set(summary.project, runsBreakdown(summary, STATS_DAYS));
          }
          this.cd.detectChanges();
        },
        error: () => {
          this.statsUnavailable = true;
          this.cd.detectChanges();
        },
      });
  }

  loadMore() {
    const project = last(this.projects);
    if (project) {
      this.load(project.cursor);
    }
  }

  confirmRemove(project: Project) {
    const title = escape(getLabel(project.title, this.language));
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_delete_project_label:Delete project?`,
      $localize`:@@message.confirm_delete_project:Project «${title}:title:» will be deleted. This can't be undone.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.remove(project));
  }

  remove({ _id }: Project) {
    this.progress.deleting = true;
    this.cd.detectChanges();

    this.http
      .delete(`projects/${_id}`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.deleting = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: () => {
          this.projects = this.projects.filter((p) => p._id !== _id);
          this.allFolders = removeFromFolders(this.allFolders, _id);
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });
  }
}
