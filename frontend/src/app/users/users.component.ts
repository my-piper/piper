import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import {
  TuiDialogService,
  TuiButton,
  TuiIcon,
  TuiLoader,
  TuiHint,
} from "@taiga-ui/core";
import { plainToInstance } from "class-transformer";
import escape from "lodash/escape";
import last from "lodash/last";
import { delay, finalize, map } from "rxjs";
import { DisplayError } from "src/models/errors";
import { User, UserRole, UsersFilter } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { confirmDelete } from "src/utils/confirm-delete";
import { mapTo, toPlain } from "src/utils/models";
import { EditUserComponent } from "./edit/edit-user.component";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import { TuiTable } from "@taiga-ui/addon-table";
import { TuiChip } from "@taiga-ui/kit";
import { WaIntersectionObserver } from "@ng-web-apis/intersection-observer";
import { DatePipe } from "@angular/common";
import { IncludesPipe } from "src/pipes/includes.pipe";
import { UserNamePipe } from "../../pipes/user-name";

/**
 * The admin's list of users, loaded page by page as the end scrolls into
 * view; the add and edit forms open in a routed dialog. The list grows with
 * every page, so it is loaded with `subscribe` rather than a resource.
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
    WaIntersectionObserver,
  ],
})
export class UsersComponent implements OnInit {
  private readonly http = inject(HttpService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);

  readonly userRole = UserRole;

  readonly users = signal<User[]>([]);
  readonly loading = signal(false);
  readonly deleting = signal(false);
  readonly error = signal<DisplayError | null>(null);
  /** The last page was not empty, so there may be more. */
  private readonly more = signal(false);
  readonly canLoadMore = computed(() => this.more() && !this.loading());

  ngOnInit() {
    this.load();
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

  // not a resource: pages are appended by cursor
  private load(cursor?: string) {
    this.loading.set(true);

    this.http
      .get("users", toPlain(mapTo({ cursor }, UsersFilter)))
      .pipe(
        delay(UI_DELAY),
        map((arr) =>
          (arr as object[]).map((plain) => plainToInstance(User, plain)),
        ),
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (users) => {
          this.more.set(users.length > 0);
          this.users.update((known) => [...known, ...users]);
        },
        error: (err) => this.error.set(err),
      });
  }

  loadMore() {
    // an item without a cursor has no next page after it: loading again would start over
    const cursor = last(this.users())?.cursor;
    if (cursor) {
      this.load(cursor);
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
