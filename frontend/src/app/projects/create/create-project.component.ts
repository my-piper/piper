import { Component, computed, inject, signal } from "@angular/core";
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
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
} from "@taiga-ui/core";
import { TuiButtonLoading, TuiChevron, TuiSelect } from "@taiga-ui/kit";
import { delay, map } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { ConflictError, DisplayError } from "src/models/errors";
import { LaunchRequest } from "src/models/launch-request";
import { Pipeline } from "src/models/pipeline";
import { Project, ProjectTeam } from "src/models/project";
import { HttpService } from "src/services/http.service";
import { MenuCountsChangedSignal } from "src/models/signals/menu-counts";
import { SignalsService } from "src/services/signals.service";
import { Team } from "src/models/team";
import { MeManager } from "src/services/me.service";
import { TeamsService } from "src/services/teams.service";
import { PERSONAL, pickableTeams, teamChoices } from "src/utils/team-choices";
import { toInstance, toPlain } from "src/utils/models";

export const TITLE_MIN_LENGTH = 5;
export const TITLE_MAX_LENGTH = 160;

/** The title as saved, without outer spaces, within the length limits. */
export function titleLength({
  value,
}: AbstractControl): ValidationErrors | null {
  const { length } = (value as string | null)?.trim() ?? "";
  return length >= TITLE_MIN_LENGTH && length <= TITLE_MAX_LENGTH
    ? null
    : { length: true };
}

/** An empty Pipeline the new Project starts from, named after its title. */
function emptyPipeline(name: string) {
  return toInstance(
    {
      name,
      version: 1,
      layout: { left: 200, top: 200, zoom: 1 },
      start: { nodes: [] },
      inputs: {},
      outputs: {},
      flows: {},
      nodes: {},
    },
    Pipeline,
  );
}

/**
 * The New project dialog: asks for the project's title and Team (personal by
 * default; ADR 0012), creates the project and opens it.
 */
@Component({
  selector: "app-create-project",
  templateUrl: "./create-project.component.html",
  styleUrls: ["./create-project.component.scss"],
  imports: [
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    ...TuiInput,
    TuiLabel,
    ...TuiNotification,
    ...TuiSelect,
    ...TuiTextfield,
  ],
})
export class CreateProjectComponent {
  private readonly http = inject(HttpService);
  private readonly signals = inject(SignalsService);
  private readonly me = inject(MeManager);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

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

  readonly progress = { creating: signal(false) };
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
        // without Teams the project can still be created as personal
        error: () => {},
      });
  }

  create() {
    if (this.form.invalid || this.progress.creating()) {
      return;
    }

    this.error.set(null);
    this.progress.creating.set(true);
    this.form.disable();

    const { title: rawTitle, team } = this.form.getRawValue();
    const title = rawTitle.trim();
    const request = new Project({
      title,
      ...(team !== PERSONAL ? { team: new ProjectTeam({ _id: team }) } : {}),
      pipeline: emptyPipeline(title),
      launchRequest: toInstance({ nodes: {}, inputs: {} }, LaunchRequest),
    });
    this.http
      .post("projects", toPlain(request))
      .pipe(
        delay(UI_DELAY),
        map((json) => toInstance(json as object, Project)),
      )
      .subscribe({
        next: ({ _id }) => {
          this.signals.emit(new MenuCountsChangedSignal());
          this.router.navigate(["..", _id], { relativeTo: this.route });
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
          this.progress.creating.set(false);
        },
      });
  }
}
