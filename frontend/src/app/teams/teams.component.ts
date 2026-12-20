import {
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { TuiTable } from "@taiga-ui/addon-table";
import {
  TuiButton,
  TuiDialogService,
  TuiHint,
  TuiIcon,
  TuiLoader,
} from "@taiga-ui/core";
import escape from "lodash/escape";
import { delay, finalize, map, switchMap } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { DisplayError } from "src/models/errors";
import { Team } from "src/models/team";
import { User } from "src/models/user";
import { TeamsService } from "src/services/teams.service";
import { confirmDelete } from "src/utils/confirm-delete";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import { addUsers, EditTeamComponent } from "./edit/edit-team.component";

/** Sorted by name without case, like `GET /api/teams`. */
function byName(teams: Team[]): Team[] {
  return [...teams].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * The admin Teams page (ADR 0012): every Team with its members' emails,
 * loading just the members' users; adding and editing open in a routed
 * dialog.
 */
@Component({
  selector: "app-teams",
  templateUrl: "./teams.component.html",
  styleUrls: ["./teams.component.scss"],
  imports: [
    ErrorDialogComponent,
    RoutedDialogComponent,
    RouterLink,
    TuiButton,
    ...TuiHint,
    TuiIcon,
    TuiLoader,
    ...TuiTable,
  ],
})
export class TeamsComponent implements OnInit {
  private readonly teamsService = inject(TeamsService);
  private readonly dialogs = inject(TuiDialogService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly teams = signal<Team[]>([]);
  readonly users = signal<User[]>([]);
  readonly progress = signal({ loading: false, deleting: false });
  readonly error = signal<DisplayError | null>(null);

  /** The open add or edit dialog, handed the members once they load. */
  private editor: EditTeamComponent | null = null;

  /** Emails by user ID. */
  private readonly emails = computed(
    () => new Map(this.users().map((u) => [u._id, u.email])),
  );

  ngOnInit() {
    this.load();
  }

  activate(modal: unknown) {
    if (modal instanceof EditTeamComponent) {
      this.editor = modal;
      modal.users.set(this.users());
      modal.added.subscribe((team) => {
        // newly picked members show by email
        this.users.update((known) => addUsers(known, modal.users()));
        this.teams.update((teams) => byName([...teams, team]));
        this.close();
      });
      modal.saved.subscribe((team) => {
        // newly picked members show by email
        this.users.update((known) => addUsers(known, modal.users()));
        this.teams.update((teams) =>
          byName(teams.map((t) => (t._id === team._id ? team : t))),
        );
        this.close();
      });
    }
  }

  private close() {
    this.router.navigate(["./"], { relativeTo: this.route });
  }

  /** A member by email, or by ID when the user is unknown. */
  memberEmails(team: Team): string {
    return this.emailsOf(team.members);
  }

  /** The Team's viewers by email (ADR 0030). */
  viewerEmails(team: Team): string {
    return this.emailsOf(team.viewers ?? []);
  }

  /** How many members and viewers the Team has. */
  countLabel({ members, viewers }: Team): string {
    const count = viewers?.length ?? 0;
    const label = plural(members.length, "member");
    return count > 0 ? `${label} · ${plural(count, "viewer")}` : label;
  }

  private emailsOf(ids: string[]): string {
    const emails = this.emails();
    return ids.map((_id) => emails.get(_id) ?? _id).join(", ");
  }

  private load() {
    this.progress.update((p) => ({ ...p, loading: true }));

    // just the members' users, not every user
    this.teamsService
      .list()
      .pipe(
        switchMap((teams) =>
          this.teamsService
            .users(teams.flatMap((t) => [...t.members, ...(t.viewers ?? [])]))
            .pipe(map((users) => [teams, users] as const)),
        ),
        delay(UI_DELAY),
        finalize(() => this.progress.update((p) => ({ ...p, loading: false }))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ([teams, users]) => {
          this.teams.set(teams);
          this.users.set(users);
          this.editor?.users.update((found) => addUsers(users, found));
        },
        error: (err: DisplayError) => this.error.set(err),
      });
  }

  confirmRemove(team: Team) {
    confirmDelete(
      this.dialogs,
      "Delete team?",
      `Team «${escape(team.name)}» will be deleted. Its projects become personal again.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.remove(team));
  }

  private remove({ _id }: Team) {
    this.progress.update((p) => ({ ...p, deleting: true }));

    this.teamsService
      .delete(_id)
      .pipe(
        delay(UI_DELAY),
        finalize(() =>
          this.progress.update((p) => ({ ...p, deleting: false })),
        ),
      )
      .subscribe({
        next: () =>
          this.teams.update((teams) => teams.filter((t) => t._id !== _id)),
        error: (err: DisplayError) => this.error.set(err),
      });
  }
}
