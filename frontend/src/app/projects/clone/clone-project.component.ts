import {
  Component,
  OnInit,
  computed,
  inject,
  input,
  signal,
} from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { Router } from "@angular/router";
import { TuiAutoFocus } from "@taiga-ui/cdk";
import {
  TuiButton,
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
} from "@taiga-ui/core";
import { TuiButtonLoading, TuiChevron, TuiSelect } from "@taiga-ui/kit";
import { delay, map } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { ConflictError, DisplayError } from "src/models/errors";
import { Project } from "src/models/project";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { MenuCountsChangedSignal } from "src/models/signals/menu-counts";
import { SignalsService } from "src/services/signals.service";
import { Team } from "src/models/team";
import { MeManager } from "src/services/me.service";
import { TeamsService } from "src/services/teams.service";
import { PERSONAL, pickableTeams, teamChoices } from "src/utils/team-choices";
import { toInstance } from "src/utils/models";
import {
  TITLE_MAX_LENGTH,
  titleLength,
} from "../create/create-project.component";

/**
 * The Clone project dialog (#590): asks for the clone's title (the source's
 * with ` (copy)`) and Team (personal by default), clones the Project the route
 * names and opens the clone. Only the source's owner and admins get its
 * secret values; anyone else is told they aren't copied.
 */
@Component({
  selector: "app-clone-project",
  templateUrl: "./clone-project.component.html",
  styleUrls: ["./clone-project.component.scss"],
  imports: [
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    ...TuiInput,
    TuiLabel,
    TuiLoader,
    ...TuiNotification,
    ...TuiSelect,
    ...TuiTextfield,
  ],
})
export class CloneProjectComponent implements OnInit {
  private readonly http = inject(HttpService);
  private readonly signals = inject(SignalsService);
  private readonly router = inject(Router);
  private readonly me = inject(MeManager);
  /** The id of the Project to clone, from the route. */
  readonly id = input.required<string>();

  readonly maxLength = TITLE_MAX_LENGTH;

  private readonly personal = "Personal";
  /** The Team select's choices: personal, then each of the user's Teams. */
  readonly teamChoices = computed(() =>
    this.teamOptions().map(({ value }) => value),
  );
  private readonly teams = signal<Team[]>([]);
  /** Follows the signed-in user, who may become an admin meanwhile. */
  private readonly teamOptions = computed(() =>
    teamChoices(pickableTeams(this.teams(), this.me.current())),
  );
  private readonly teamNames = computed(
    () => new Map(this.teamOptions().map(({ value, name }) => [value, name])),
  );
  teamLabel = (team: string) =>
    team === PERSONAL ? this.personal : (this.teamNames().get(team) ?? team);

  /** The Project being cloned, once loaded. */
  readonly source = signal<Project | null>(null);
  /** Whether the clone gets the source's secret values (owner or admin). */
  readonly keepsSecrets = signal(false);

  private readonly state = signal({ loading: true, saving: false });
  /**
   * `saving` keeps the routed dialog open on Esc while the clone is stored:
   * the dialog reads it as a plain `SavingContent`, the template through the
   * signal underneath.
   */
  get progress(): { readonly loading: boolean; readonly saving: boolean } {
    return this.state();
  }
  readonly error = signal<DisplayError | null>(null);

  form = inject(FormBuilder).group({
    title: [null as string | null, [Validators.required, titleLength]],
    team: [PERSONAL],
  });

  constructor() {
    inject(TeamsService)
      .list()
      .subscribe({
        next: (teams) => this.teams.set(teams),
        // without Teams the clone can still be personal
        error: () => {},
      });
  }

  ngOnInit() {
    this.form.disable();
    this.http
      .get(`projects/${this.id()}`)
      .pipe(map((json) => toInstance(json as object, Project)))
      .subscribe({
        next: (source) => {
          const user = this.me.current();
          this.keepsSecrets.set(
            source.createdBy?._id === user?._id ||
              !!user?.roles?.includes(UserRole.admin),
          );
          this.form.enable();
          this.form.controls.title.setValue(
            copyTitle(source.title ?? "", TITLE_MAX_LENGTH),
          );
          this.source.set(source);
          this.state.update((state) => ({ ...state, loading: false }));
        },
        error: (err: DisplayError) => {
          this.error.set(err);
          this.state.update((state) => ({ ...state, loading: false }));
        },
      });
  }

  clone() {
    const source = this.source();
    if (!source || this.form.invalid || this.progress.saving) {
      return;
    }

    this.error.set(null);
    this.state.update((state) => ({ ...state, saving: true }));
    this.form.disable();

    const { title, team } = this.form.getRawValue();
    this.http
      .post(`projects/${source._id}/clone`, {
        title: title.trim(),
        ...(team !== PERSONAL ? { team: { _id: team } } : {}),
      })
      .pipe(
        delay(UI_DELAY),
        map((json) => toInstance(json as object, Project)),
      )
      .subscribe({
        next: ({ _id }) => {
          this.signals.emit(new MenuCountsChangedSignal());
          this.router.navigate(["/projects", _id]);
        },
        error: (err: DisplayError) => {
          // enabling validates again, so the server's verdict comes after;
          // the signals set last render the form's new state
          this.form.enable();
          if (err instanceof ConflictError) {
            this.form.controls.title.setErrors({ taken: true });
            this.form.controls.title.markAsTouched();
          } else {
            this.error.set(err);
          }
          this.state.update((state) => ({ ...state, saving: false }));
        },
      });
  }
}

/**
 * `title (copy)`, the title cut so the whole fits `max` UTF-16 units, the
 * measure of the title validator, without splitting a character.
 */
function copyTitle(title: string, max: number) {
  const suffix = " (copy)";
  const chars = [...title];
  while (chars.join("").length + suffix.length > max) {
    chars.pop();
  }
  return chars.join("") + suffix;
}
