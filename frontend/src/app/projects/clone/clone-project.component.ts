import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  inject,
} from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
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
import { MeManager } from "src/services/me.service";
import { TeamsService } from "src/services/teams.service";
import { PERSONAL, teamChoices } from "src/utils/team-choices";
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
  changeDetection: ChangeDetectionStrategy.OnPush,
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
export class CloneProjectComponent {
  private readonly http = inject(HttpService);
  private readonly router = inject(Router);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly me = inject(MeManager);
  private readonly sourceId =
    inject(ActivatedRoute).snapshot.paramMap.get("id");

  readonly maxLength = TITLE_MAX_LENGTH;

  private readonly personal = $localize`:@@label.personal:Personal`;
  /** The Team select's choices: personal, then each of the user's Teams. */
  teamChoices: string[] = [PERSONAL];
  private teamNames = new Map<string, string>();
  teamLabel = (team: string) =>
    team === PERSONAL ? this.personal : (this.teamNames.get(team) ?? team);

  /** The Project being cloned, once loaded. */
  source: Project | null = null;
  /** Whether the clone gets the source's secret values (owner or admin). */
  keepsSecrets = false;

  // `saving` keeps the routed dialog open on Esc while the clone is stored
  progress = { loading: true, saving: false };
  error: DisplayError | null = null;

  form = inject(FormBuilder).group({
    title: [null as string | null, [Validators.required, titleLength]],
    team: [PERSONAL],
  });

  constructor() {
    this.form.disable();
    this.http
      .get(`projects/${this.sourceId}`)
      .pipe(map((json) => toInstance(json as object, Project)))
      .subscribe({
        next: (source) => {
          this.source = source;
          const user = this.me.user;
          this.keepsSecrets =
            source.createdBy?._id === user?._id ||
            !!user?.roles?.includes(UserRole.admin);
          this.progress.loading = false;
          this.form.enable();
          this.form.controls.title.setValue(
            copyTitle(source.title ?? "", TITLE_MAX_LENGTH),
          );
          this.cd.markForCheck();
        },
        error: (err: DisplayError) => {
          this.progress.loading = false;
          this.error = err;
          this.cd.markForCheck();
        },
      });

    inject(TeamsService)
      .list()
      .subscribe({
        next: (teams) => {
          const choices = teamChoices(teams);
          this.teamChoices = choices.map(({ value }) => value);
          this.teamNames = new Map(
            choices.map(({ value, name }) => [value, name]),
          );
          this.cd.markForCheck();
        },
        // without Teams the clone can still be personal
        error: () => {},
      });
  }

  clone() {
    if (!this.source || this.form.invalid || this.progress.saving) {
      return;
    }

    this.error = null;
    this.progress.saving = true;
    this.form.disable();
    this.cd.markForCheck();

    const { title, team } = this.form.getRawValue();
    this.http
      .post(`projects/${this.source._id}/clone`, {
        title: title.trim(),
        ...(team !== PERSONAL ? { team: { _id: team } } : {}),
      })
      .pipe(
        delay(UI_DELAY),
        map((json) => toInstance(json as object, Project)),
      )
      .subscribe({
        next: ({ _id }) => this.router.navigate(["/projects", _id]),
        error: (err: DisplayError) => {
          this.progress.saving = false;
          // enabling validates again, so the server's verdict comes after
          this.form.enable();
          if (err instanceof ConflictError) {
            this.form.controls.title.setErrors({ taken: true });
            this.form.controls.title.markAsTouched();
          } else {
            this.error = err;
          }
          this.cd.markForCheck();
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
