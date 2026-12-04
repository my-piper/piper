import {
  ChangeDetectorRef,
  Component,
  Input,
  OnInit,
  ChangeDetectionStrategy,
  inject,
  output,
} from "@angular/core";
import { FormBuilder, Validators } from "@angular/forms";
import { delay, finalize, map } from "rxjs";
import { AppError } from "src/models/errors";
import {
  Project,
  ProjectLock,
  ProjectSettings,
  ProjectTeam,
} from "src/models/project";
import { Team } from "src/models/team";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { MeManager } from "src/services/me.service";
import { TeamsService } from "src/services/teams.service";
import { PERSONAL, teamChoices } from "src/utils/team-choices";
import { UI_DELAY } from "src/consts/ui";
import { toInstance } from "src/utils/models";

// option values that can never collide with a real Folder name; "no Folder"
// gets one too, as Taiga shows a null select value as empty
const NO_FOLDER = "\u0000none";
const NEW_FOLDER = "\u0000new";

/**
 * Moves a Project into a Folder (`group` on the wire), a new one or none, and
 * shares it with a Team or makes it personal. Everyone who opens the Project
 * sees its Team; only its owner and admins may change it (ADR 0012). Admins
 * also lock and unlock it here, so only admins may deploy or delete it
 * (ADR 0019).
 */
@Component({
  selector: "app-project-settings",
  templateUrl: "./project-settings.component.html",
  styleUrls: ["./project-settings.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class ProjectSettingsComponent implements OnInit {
  readonly NEW_FOLDER = NEW_FOLDER;

  private texts = {
    noFolder: $localize`:@@label.no_folder:No folder`,
    newFolder: $localize`:@@label.new_folder_option:+ New folder…`,
    personal: $localize`:@@label.personal:Personal`,
  };

  /** The Folder select's labels: its sentinel options and Folder names. */
  folderLabel = (folder: string) =>
    folder === NO_FOLDER
      ? this.texts.noFolder
      : folder === NEW_FOLDER
        ? this.texts.newFolder
        : folder;

  private readonly teamsService = inject(TeamsService);
  private readonly me = inject(MeManager);

  _project!: Project;
  /** The user's Teams (every Team for admins). */
  private teams: Team[] = [];
  /** The Team select's choices: personal, then each Team's ID. */
  teamChoices: string[] = [PERSONAL];
  private teamNames = new Map<string, string>();
  /** The Team select's labels. */
  teamLabel = (team: string) =>
    team === PERSONAL
      ? this.texts.personal
      : (this.teamNames.get(team) ?? team);

  progress = { saving: false, locking: false };
  error!: AppError;
  private groups: string[] = [];
  /** The Folder select's choices: none, every existing Folder, a new one. */
  folders = [NO_FOLDER, NEW_FOLDER];

  @Input()
  set project(project: Project) {
    this._project = project;
    this.build();
  }
  get project() {
    return this._project;
  }

  readonly updated = output<Project>();
  /** The Project's lock after an admin locked it, or null once unlocked. */
  readonly lockChanged = output<ProjectLock | null>();

  form = this.fb.group({
    group: this.fb.control<string>(NO_FOLDER),
    newGroup: this.fb.control<string>({ value: null, disabled: true }, [
      Validators.required,
      Validators.pattern(/\S/),
    ]),
    team: this.fb.control<string>(PERSONAL),
  });

  /** Only the project's owner and admins may change its Team. */
  get canChangeTeam(): boolean {
    const user = this.me.user;
    return (
      !!user &&
      (user.roles?.includes(UserRole.admin) ||
        user._id === this.project?.createdBy?._id)
    );
  }

  /** Only admins lock and unlock a project (ADR 0019). */
  get canLock(): boolean {
    return !!this.me.user?.roles?.includes(UserRole.admin);
  }

  constructor(
    private fb: FormBuilder,
    private http: HttpService,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.form.controls.group.valueChanges.subscribe((group) => {
      const { newGroup } = this.form.controls;
      if (group === NEW_FOLDER) {
        newGroup.enable();
      } else {
        newGroup.disable();
      }
    });

    this.http
      .get("projects/groups")
      .pipe(map((arr) => arr as string[]))
      .subscribe({
        next: (groups) => {
          this.setFolders(groups);
          this.cd.detectChanges();
        },
        error: (err) => (this.error = err),
      });

    this.teamsService.list().subscribe({
      next: (teams) => {
        this.teams = teams;
        this.setTeams();
        this.cd.detectChanges();
      },
      error: (err) => (this.error = err),
    });
  }

  /** Lists the Teams, keeping the Project's own even when the user isn't in it. */
  private setTeams() {
    const choices = teamChoices(this.teams, this.project.team);
    this.teamChoices = choices.map(({ value }) => value);
    this.teamNames = new Map(choices.map(({ value, name }) => [value, name]));
  }

  private get currentTeam(): string {
    return this.project.team?._id ?? PERSONAL;
  }

  /** Lists the Folders, keeping the Project's own even when the API omits it. */
  private setFolders(groups: string[]) {
    const { group } = this.project;
    this.groups =
      group && !groups.includes(group) ? [group, ...groups] : groups;
    this.folders = [NO_FOLDER, ...this.groups, NEW_FOLDER];
  }

  private build() {
    const { group } = this.project;
    this.setFolders(this.groups);
    this.setTeams();
    this.form.patchValue({
      group: group || NO_FOLDER,
      newGroup: null,
      team: this.currentTeam,
    });
    const { team } = this.form.controls;
    if (this.canChangeTeam) {
      team.enable();
    } else {
      team.disable();
    }
  }

  save() {
    this.progress.saving = true;
    this.cd.detectChanges();

    const { group, newGroup, team } = this.form.getRawValue();
    const value =
      group === NEW_FOLDER ? newGroup : group === NO_FOLDER ? null : group;
    const request = new ProjectSettings({ group: value?.trim() || null });
    // left out, the Team stays; only the owner and admins may send it
    if (team !== this.currentTeam) {
      request.team = team === PERSONAL ? null : new ProjectTeam({ _id: team });
    }
    this.http
      .post(`projects/${this.project._id}/settings`, request)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.saving = false;
          this.cd.detectChanges();
        }),
        map((json) => toInstance(json as object, Project)),
      )
      .subscribe({
        next: (project) => this.updated.emit(project),
        error: (err) => (this.error = err),
      });
  }

  /** Locks or unlocks the Project at once, apart from the form. */
  toggleLock() {
    this.progress.locking = true;
    this.cd.detectChanges();

    const url = `projects/${this.project._id}/lock`;
    const request = this.project.lock
      ? this.http.delete(url).pipe(map((): ProjectLock | null => null))
      : this.http
          .put(url, {})
          .pipe(map((json) => toInstance(json as object, ProjectLock)));
    request
      .pipe(
        finalize(() => {
          this.progress.locking = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: (lock) => {
          this.project.lock = lock;
          this.lockChanged.emit(lock);
        },
        error: (err) => (this.error = err),
      });
  }
}
