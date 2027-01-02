import {
  Component,
  OnInit,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from "@angular/core";
import {
  AbstractControl,
  FormBuilder,
  FormControl,
  Validators,
  ReactiveFormsModule,
} from "@angular/forms";
import { toSignal } from "@angular/core/rxjs-interop";
import { defaultIfEmpty, delay, finalize, map, of, switchMap } from "rxjs";
import { AppError } from "src/models/errors";
import {
  accessOf,
  Project,
  ProjectArchive,
  ProjectLock,
  ProjectSettings,
  ProjectTeam,
} from "src/models/project";
import { Team } from "src/models/team";
import { HttpService } from "src/services/http.service";
import { MeManager } from "src/services/me.service";
import { TeamsService } from "src/services/teams.service";
import { PERSONAL, pickableTeams, teamChoices } from "src/utils/team-choices";
import { UI_DELAY } from "src/consts/ui";
import { toInstance } from "src/utils/models";
import { formatSla, MAX_SLA_SECONDS } from "src/utils/sla";
import {
  TuiButton,
  TuiDialogService,
  TuiNotification,
  TuiDropdown,
  TuiError,
  TuiInput,
  TuiNumberFormat,
} from "@taiga-ui/core";
import {
  TuiChevron,
  TuiInputNumber,
  TuiSwitch,
  TuiButtonLoading,
  TuiSelect,
  TUI_CONFIRM,
  type TuiConfirmData,
} from "@taiga-ui/kit";

// option values that can never collide with a real Folder name; "no Folder"
// gets one too, as Taiga shows a null select value as empty
const NO_FOLDER = "\u0000none";
const NEW_FOLDER = "\u0000new";

type SlaFields = { minutes: number | null; seconds: number | null };

/** The SLA typed as minutes and seconds; null when both are empty. */
function slaOf({ minutes, seconds }: SlaFields): number | null {
  return minutes === null && seconds === null
    ? null
    : (minutes ?? 0) * 60 + (seconds ?? 0);
}

function validSla({ value }: AbstractControl<SlaFields>) {
  const sla = slaOf(value);
  return sla === null || (sla >= 1 && sla <= MAX_SLA_SECONDS)
    ? null
    : { sla: true };
}

/**
 * Moves a Project into a Folder (`group` on the wire), a new one or none, and
 * shares it with a Team or makes it personal. Everyone who opens the Project
 * sees its Team; only its owner and admins may change it (ADR 0012). Admins
 * also lock and unlock it here, so only admins may deploy or delete it
 * (ADR 0019), delete its live Deploys (ADR 0038) or change its tests (ADR 0041)
 * or its SLA. How many versions each Deploy address keeps (`keepDeploys`,
 * ADR 0023) and the SLA (`slaSeconds`, #1180) are set here too.
 */
@Component({
  selector: "app-project-settings",
  templateUrl: "./project-settings.component.html",
  styleUrls: ["./project-settings.component.scss"],
  imports: [
    TuiButton,
    ReactiveFormsModule,
    TuiChevron,
    TuiSwitch,
    TuiButtonLoading,
    TuiNotification,
    TuiDropdown,
    TuiInput,
    TuiError,
    TuiInputNumber,
    TuiNumberFormat,
    TuiSelect,
  ],
})
export class ProjectSettingsComponent implements OnInit {
  readonly NEW_FOLDER = NEW_FOLDER;

  private texts = {
    noFolder: "No folder",
    newFolder: "+ New folder…",
    personal: "Personal",
  };

  /** The Folder select's labels: its sentinel options and Folder names. */
  folderLabel = (folder: string) =>
    folder === NO_FOLDER
      ? this.texts.noFolder
      : folder === NEW_FOLDER
        ? this.texts.newFolder
        : folder;

  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpService);
  private readonly teamsService = inject(TeamsService);
  private readonly me = inject(MeManager);
  private readonly dialogs = inject(TuiDialogService);

  readonly project = input.required<Project>();

  /** The user's Teams (every Team for admins). */
  private readonly teams = signal<Team[]>([]);
  /** The Teams, keeping the Project's own even when the user isn't in it. */
  private readonly teamOptions = computed(() =>
    teamChoices(
      pickableTeams(this.teams(), this.me.current()),
      this.project().team,
    ),
  );
  /** The Team select's choices: personal, then each Team's ID. */
  readonly teamChoices = computed(() =>
    this.teamOptions().map(({ value }) => value),
  );
  private readonly teamNames = computed(
    () => new Map(this.teamOptions().map(({ value, name }) => [value, name])),
  );
  /** The Team select's labels. */
  teamLabel = (team: string) =>
    team === PERSONAL
      ? this.texts.personal
      : (this.teamNames().get(team) ?? team);

  readonly progress = { saving: signal(false) };
  readonly error = signal<AppError | null>(null);
  private readonly groups = signal<string[]>([]);
  /**
   * The Folder select's choices: none, every existing Folder (the Project's
   * own even when the API omits it), a new one.
   */
  readonly folders = computed(() => {
    const { group } = this.project();
    const groups = this.groups();
    const all = group && !groups.includes(group) ? [group, ...groups] : groups;
    return [NO_FOLDER, ...all, NEW_FOLDER];
  });

  readonly updated = output<Project>();
  /** The Project's lock, as bound and after each lock or unlock here. */
  readonly lock = linkedSignal<ProjectLock | null>(
    () => this.project().lock ?? null,
  );
  /** The Project's lock after an admin locked it, or null once unlocked. */
  readonly lockChanged = output<ProjectLock | null>();
  /**
   * The lock switch, outside the settings form: it locks or unlocks at once.
   * Taiga's switch disables itself without a form control (#715).
   */
  readonly lockControl = new FormControl(false, { nonNullable: true });

  /** The Project's archive, as bound and after each change here. */
  readonly archive = linkedSignal<ProjectArchive | null>(
    () => this.project().archive ?? null,
  );
  /** The Project's archive once archived here, or null once unarchived. */
  readonly archiveChanged = output<ProjectArchive | null>();
  /** The archive switch: like the lock's, it applies at once. */
  readonly archiveControl = new FormControl(false, { nonNullable: true });

  form = this.fb.group({
    group: this.fb.control<string>(NO_FOLDER),
    newGroup: this.fb.control<string>({ value: null, disabled: true }, [
      Validators.required,
      Validators.pattern(/\S/),
    ]),
    team: this.fb.control<string>(PERSONAL),
    // empty keeps every version of each Deploy (#786)
    keepDeploys: this.fb.control<number | null>(null, Validators.min(2)),
    // both empty: no SLA (#1180)
    sla: this.fb.group(
      {
        minutes: this.fb.control<number | null>(null),
        seconds: this.fb.control<number | null>(null),
      },
      { validators: validSla },
    ),
  });

  private readonly slaEvents = toSignal(this.form.controls.sla.events);
  /** Why the SLA can't be saved, else null. */
  readonly slaError = computed(() => {
    this.slaEvents();
    return this.form.controls.sla.hasError("sla")
      ? "Enter 1 second to 24 hours, or leave it empty for no SLA."
      : null;
  });

  // the control's value changes, which OnPush can't see
  private readonly keepDeploysEvents = toSignal(
    this.form.controls.keepDeploys.events,
  );
  /** Why Keep last deploys can't be saved, else null. */
  readonly keepDeploysError = computed(() => {
    this.keepDeploysEvents();
    const { keepDeploys } = this.form.controls;
    return keepDeploys.hasError("min")
      ? "Keep at least 2 deploys, or leave it empty to keep all."
      : null;
  });

  /** Only the project's owner and admins may change its Team. */
  readonly canChangeTeam = computed(() => accessOf(this.project()).transfer);

  /** Whoever may edit the project sets its SLA; on a locked one admins. */
  readonly canEditSla = computed(() => accessOf(this.project()).editSla);
  /** The SLA as text, for who may not change it. */
  readonly slaText = computed(() => {
    const { slaSeconds } = this.project();
    return slaSeconds ? formatSla(slaSeconds) : "not set";
  });

  /** Only admins lock and unlock a project (ADR 0019). */
  readonly canLock = this.me.admin;

  /** Whoever may deploy archives; on a locked Project admins (ADR 0042). */
  readonly canArchive = computed(() => accessOf(this.project()).archive);

  constructor() {
    // the form is not a signal: it takes each Project bound
    effect(() => {
      const project = this.project();
      untracked(() => this.build(project));
    });
    effect(() => {
      const locked = !!this.lock();
      untracked(() => this.lockControl.setValue(locked, { emitEvent: false }));
    });
    effect(() => {
      const archived = !!this.archive();
      untracked(() =>
        this.archiveControl.setValue(archived, { emitEvent: false }),
      );
    });
  }

  ngOnInit() {
    this.form.controls.group.valueChanges.subscribe((group) => {
      const { newGroup } = this.form.controls;
      if (group === NEW_FOLDER) {
        newGroup.enable();
      } else {
        newGroup.disable();
      }
    });

    this.lockControl.valueChanges.subscribe((locked) =>
      this.toggleLock(locked),
    );
    this.archiveControl.valueChanges.subscribe((archived) =>
      this.toggleArchive(archived),
    );

    this.http
      .get("projects/groups")
      .pipe(map((arr) => arr as string[]))
      .subscribe({
        next: (groups) => this.groups.set(groups),
        error: (err) => this.error.set(err),
      });

    this.teamsService.list().subscribe({
      next: (teams) => this.teams.set(teams),
      error: (err) => this.error.set(err),
    });
  }

  private get currentTeam(): string {
    return this.project().team?._id ?? PERSONAL;
  }

  private build({ group, keepDeploys, slaSeconds }: Project) {
    this.form.patchValue({
      group: group || NO_FOLDER,
      newGroup: null,
      team: this.currentTeam,
      keepDeploys: keepDeploys ?? null,
      sla: {
        minutes: slaSeconds ? Math.floor(slaSeconds / 60) : null,
        seconds: slaSeconds ? slaSeconds % 60 : null,
      },
    });
    const { team } = this.form.controls;
    if (this.canChangeTeam()) {
      team.enable();
    } else {
      team.disable();
    }
  }

  save() {
    this.progress.saving.set(true);

    const { group, newGroup, team, keepDeploys, sla } = this.form.getRawValue();
    const value =
      group === NEW_FOLDER ? newGroup : group === NO_FOLDER ? null : group;
    const request = new ProjectSettings({
      group: value?.trim() || null,
      keepDeploys: keepDeploys ?? null,
    });
    // left out, the SLA stays
    if (this.canEditSla()) {
      request.slaSeconds = slaOf(sla as SlaFields);
    }
    // left out, the Team stays; only the owner and admins may send it
    if (team !== this.currentTeam) {
      request.team = team === PERSONAL ? null : new ProjectTeam({ _id: team });
    }
    this.http
      .post(`projects/${this.project()._id}/settings`, request)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.saving.set(false)),
        map((json) => toInstance(json as object, Project)),
      )
      .subscribe({
        next: (project) => this.updated.emit(project),
        error: (err) => this.error.set(err),
      });
  }

  /** Locks or unlocks the Project at once; a failure turns the switch back. */
  private toggleLock(locked: boolean) {
    this.lockControl.disable({ emitEvent: false });

    const url = `projects/${this.project()._id}/lock`;
    const request = locked
      ? this.http
          .put(url, {})
          .pipe(map((json) => toInstance(json as object, ProjectLock)))
      : this.http.delete(url).pipe(map((): ProjectLock | null => null));
    request
      .pipe(finalize(() => this.lockControl.enable({ emitEvent: false })))
      .subscribe({
        next: (lock) => {
          // the host applies it to its Project
          this.lock.set(lock);
          this.lockChanged.emit(lock);
        },
        error: (err) => {
          this.lockControl.setValue(!locked, { emitEvent: false });
          this.error.set(err);
        },
      });
  }

  /**
   * Archives or unarchives the Project at once. Archiving one with Deploys
   * asks first, as they stop answering calls; Cancel and a failure turn the
   * switch back.
   */
  private toggleArchive(archived: boolean) {
    this.archiveControl.disable({ emitEvent: false });

    const url = `projects/${this.project()._id}/archive`;
    const request = archived
      ? this.http.get(url).pipe(
          switchMap((effect) => {
            const { deploys } = effect as { deploys: number };
            return deploys > 0 ? this.confirmArchive(deploys) : of(true);
          }),
          switchMap((confirmed) =>
            confirmed
              ? this.http
                  .put(url, {})
                  .pipe(
                    map((json) => toInstance(json as object, ProjectArchive)),
                  )
              : of(undefined),
          ),
        )
      : this.http.delete(url).pipe(map((): ProjectArchive | null => null));
    request
      .pipe(finalize(() => this.archiveControl.enable({ emitEvent: false })))
      .subscribe({
        next: (archive) => {
          if (archive === undefined) {
            this.archiveControl.setValue(false, { emitEvent: false });
            return;
          }
          // the host applies it to its Project
          this.archive.set(archive);
          this.archiveChanged.emit(archive);
        },
        error: (err) => {
          this.archiveControl.setValue(!archived, { emitEvent: false });
          this.error.set(err);
        },
      });
  }

  /** Asks before the Project's Deploys stop answering; false on Cancel. */
  private confirmArchive(deploys: number) {
    const what =
      deploys === 1 ? "Its deploy stops" : `Its ${deploys} deploys stop`;
    return (
      this.dialogs
        .open<boolean>(TUI_CONFIRM, {
          label: "Archive project?",
          size: "s",
          data: {
            content: `${what} answering calls until the project is unarchived.`,
            yes: "Archive",
            no: "Cancel",
            appearance: ["primary", "flat-grayscale"],
          } satisfies TuiConfirmData,
        })
        // Esc and the close button complete it without a value
        .pipe(
          map((confirmed) => !!confirmed),
          defaultIfEmpty(false),
        )
    );
  }
}
