import { Component, DestroyRef, OnInit, inject, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import {
  TuiDialogService,
  TuiButton,
  TuiIcon,
  TuiLoader,
  TuiHint,
} from "@taiga-ui/core";
import escape from "lodash/escape";
import { delay, finalize, map } from "rxjs";
import { CursorPager } from "src/utils/cursor-pager";
import { DisplayError } from "src/models/errors";
import { User, UserRole, UsersFilter } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { confirmDelete } from "src/utils/confirm-delete";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { EditUserComponent } from "./edit/edit-user.component";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiChip } from "@taiga-ui/kit";
import { LoadMoreComponent } from "../load-more/load-more.component";
import { DatePipe } from "@angular/common";
import { IncludesPipe } from "src/pipes/includes.pipe";
import { UserNamePipe } from "../../pipes/user-name";

/**
 * How many users a page asks for. A page shorter than this is the last one
 * (ADR 0028).
 */
export const PAGE_SIZE = 30;

/**
 * The admin's list of users, loaded page by page as the end scrolls into
 * view; the add and edit forms open in a routed dialog. The list grows with
 * every page, so a `CursorPager` reads it rather than a resource.
 */
@Component({
  selector: "app-users",
  templateUrl: "./users.component.html",
  styleUrls: ["./users.component.scss"],
  imports: [
    ErrorDialogComponent,
    RoutedDialogComponent,
    TuiButton,
    RouterLink,
    TuiIcon,
    TuiChip,
    TuiLoader,
    DatePipe,
    IncludesPipe,
    UserNamePipe,
    TuiTable,
    TuiHint,
    LoadMoreComponent,
  ],
})
export class UsersComponent implements OnInit {
  private readonly http = inject(HttpService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);

  readonly userRole = UserRole;

  readonly deleting = signal(false);
  readonly error = signal<DisplayError | null>(null);
  readonly pager = new CursorPager<User>({
    limit: PAGE_SIZE,
    fetch: (cursor, limit) =>
      this.http
        .get("users", toPlain(mapTo({ cursor, limit }, UsersFilter)))
        .pipe(
          delay(UI_DELAY),
          map((arr) =>
            (arr as object[]).map((plain) => toInstance(plain, User)),
          ),
        ),
    onError: (err) => this.error.set(err),
  });
  readonly users = this.pager.items;

  ngOnInit() {
    this.pager.reload();
  }

  activate(modal: unknown) {
    if (modal instanceof EditUserComponent) {
      modal.added.subscribe((user) =>
        this.users.update((users) => [user, ...users]),
      );
      modal.saved.subscribe((saved) =>
        // a new object, so OnPush rows see the change; the listed user's
        // fields the response lacks (its page `cursor`) stay
        this.users.update((users) =>
          users.map((u) =>
            u._id === saved._id ? Object.assign(new User(), u, saved) : u,
          ),
        ),
      );

      const back = () =>
        this.router.navigate(["./"], { relativeTo: this.route });
      modal.added.subscribe(back);
      modal.saved.subscribe(back);
    }
  }

  confirmRemove(user: User) {
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_delete_user_label:Delete user?`,
      $localize`:@@message.confirm_delete_user:User «${escape(user.email ?? user._id)}:login:» will be deleted. This can't be undone.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        // the list may have changed while the dialog was open
        if (this.users().some((u) => u._id === user._id)) {
          this.remove(user);
        }
      });
  }

  private remove({ _id }: User) {
    this.deleting.set(true);

    this.http
      .delete(`users/${_id}`)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.deleting.set(false)),
      )
      .subscribe({
        // by ID: the list may have changed meanwhile
        next: () =>
          this.users.update((users) => users.filter((u) => u._id !== _id)),
        error: (err) => this.error.set(err),
      });
  }
}
