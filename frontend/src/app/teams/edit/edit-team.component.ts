import {
  Component,
  computed,
  inject,
  output,
  signal,
  input,
} from "@angular/core";
import { routeStream, routeObject } from "src/app/utils/route";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { TuiAutoFocus } from "@taiga-ui/cdk";
import {
  TuiButton,
  TuiDataList,
  TuiFilterByInputPipe,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
} from "@taiga-ui/core";
import {
  TuiButtonLoading,
  TuiChevron,
  TuiInputChip,
  TuiMultiSelect,
} from "@taiga-ui/kit";
import {
  catchError,
  debounceTime,
  delay,
  distinctUntilChanged,
  map,
  of,
  Subject,
  switchMap,
} from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { ConflictError, DisplayError } from "src/models/errors";
import { Team, TeamRequest } from "src/models/team";
import { User } from "src/models/user";
import { TeamsService } from "src/services/teams.service";

export const NAME_MAX_LENGTH = 100;

/** How long typing in the member picker pauses before it searches. */
export const MEMBER_SEARCH_DEBOUNCE = 300;

/** `known` and the users of `more` it lacks. */
export function addUsers(known: User[], more: User[]): User[] {
  const ids = new Set(known.map((u) => u._id));
  return [...known, ...more.filter((u) => !ids.has(u._id))];
}

/** The name as saved, without outer spaces, within the backend's limits. */
function nameLength({ value }: AbstractControl): ValidationErrors | null {
  const { length } = (value as string | null)?.trim() ?? "";
  return length >= 1 && length <= NAME_MAX_LENGTH ? null : { length: true };
}

/**
 * The add and edit Team dialog: a name and the members, picked by email
 * from the users `GET /api/users?search=` finds. The Teams page hands over
 * the members' users it loaded.
 */
@Component({
  selector: "app-edit-team",
  templateUrl: "./edit-team.component.html",
  styleUrls: ["./edit-team.component.scss"],
  imports: [
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    ...TuiDataList,
    TuiFilterByInputPipe,
    ...TuiInput,
    ...TuiInputChip,
    TuiLabel,
    ...TuiMultiSelect,
    ...TuiNotification,
    ...TuiTextfield,
  ],
})
export class EditTeamComponent {
  // route params and resolved data (#712)
  protected readonly routedTeam = input<Team | undefined, unknown>(undefined, {
    alias: "team",
    transform: routeObject<Team>,
  });
  /** The routed data as a stream, like `ActivatedRoute.data`. */
  private readonly routeData = routeStream(
    computed(() => ({ team: this.routedTeam() })),
  );

  private readonly teams = inject(TeamsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly maxLength = NAME_MAX_LENGTH;

  /**
   * The users known by email: the members, set by the Teams page once it
   * has loaded them, and every user the picker found since.
   */
  readonly users = signal<User[]>([]);

  /** IDs of the users the picker found for the typed text. */
  readonly found = signal<string[]>([]);

  private readonly search$ = new Subject<string>();

  readonly added = output<Team>();
  readonly saved = output<Team>();

  team: Team | null = null;
  readonly saving = signal(false);
  readonly error = signal<DisplayError | null>(null);

  /** For the routed dialog, which keeps itself open on Esc while saving. */
  get progress() {
    return { saving: this.saving() };
  }

  form = inject(FormBuilder).group({
    name: [null as string | null, [Validators.required, nameLength]],
    members: [[] as string[]],
  });

  private readonly emails = computed(
    () => new Map(this.users().map((u) => [u._id, u.email])),
  );

  /** Shows a user ID by email; the member picker searches by it too. */
  readonly stringify = (_id: string): string => this.emails().get(_id) ?? _id;

  /** Typed text that is no user's ID can't become a member. */
  readonly notUser = (_id: string): boolean => !this.emails().has(_id);

  constructor() {
    this.routeData
      .pipe(takeUntilDestroyed())
      .subscribe(({ team }) => this.setTeam(team ?? null));

    this.search$
      .pipe(
        debounceTime(MEMBER_SEARCH_DEBOUNCE),
        map((text) => text.trim()),
        distinctUntilChanged(),
        // a failed search leaves the picker empty; the error is logged
        switchMap((text) =>
          this.teams.searchUsers(text).pipe(catchError(() => of([]))),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((users) => this.setFound(users));
  }

  /** Searches users by the typed text; focusing searches too. */
  searchMembers(text: string) {
    this.search$.next(text);
  }

  private setFound(users: User[]) {
    this.users.update((known) => addUsers(known, users));
    this.found.set(users.map((u) => u._id));
  }

  private setTeam(team: Team | null) {
    this.team = team;
    if (team) {
      this.form.patchValue({ name: team.name, members: [...team.members] });
    }
  }

  cancel() {
    this.router.navigate([".."], { relativeTo: this.route });
  }

  save() {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.saving()) {
      return;
    }

    this.error.set(null);
    this.saving.set(true);
    this.form.disable();

    const { name, members } = this.form.getRawValue();
    const request = new TeamRequest({ name: name.trim(), members });
    (this.team
      ? this.teams.update(this.team._id, request)
      : this.teams.create(request)
    )
      .pipe(delay(UI_DELAY))
      .subscribe({
        next: (team) => {
          this.saving.set(false);
          this.form.enable();
          if (this.team) {
            this.saved.emit(team);
          } else {
            this.added.emit(team);
          }
        },
        error: (err: DisplayError) => {
          // enabling validates again, so the server's verdict comes after;
          // setting `saving` last renders the form's new state
          this.form.enable();
          if (err instanceof ConflictError) {
            this.form.controls.name.setErrors({ taken: true });
            this.form.controls.name.markAsTouched();
          } else {
            this.error.set(err);
          }
          this.saving.set(false);
        },
      });
  }
}
