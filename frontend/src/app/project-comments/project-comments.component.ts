import { Component, DestroyRef, inject, signal, input } from "@angular/core";
import { takeUntilDestroyed, toObservable } from "@angular/core/rxjs-interop";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import {
  TuiDialogService,
  TuiButton,
  TuiHint,
  TuiLink,
  TuiLoader,
} from "@taiga-ui/core";
import { delay, finalize, map } from "rxjs";
import { AppConfig } from "src/models/app-config";
import { DisplayError } from "src/models/errors";
import {
  Project,
  ProjectComment,
  ProjectCommentsFilter,
} from "src/models/project";
import { UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { confirmDelete } from "src/utils/confirm-delete";
import { CursorPager } from "src/utils/cursor-pager";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { TuiButtonLoading, TuiTextarea } from "@taiga-ui/kit";
import { WaIntersectionObserver } from "@ng-web-apis/intersection-observer";
import { DatePipe } from "@angular/common";
import { TimePassedPipe } from "src/pipes/time-passed.pipe";
import { UserNamePipe } from "../../pipes/user-name";
import { CanPipe } from "src/pipes/can";
import { MarkdownPipe } from "src/pipes/markdown";

/** How many comments a page asks for (ADR 0028). */
const PAGE_SIZE = 20;

@Component({
  selector: "app-project-comments",
  templateUrl: "./project-comments.component.html",
  styleUrls: ["./project-comments.component.scss"],
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiLink,
    TuiLoader,
    DatePipe,
    TimePassedPipe,
    UserNamePipe,
    MarkdownPipe,
    CanPipe,
    TuiTextarea,
    TuiHint,
    WaIntersectionObserver,
  ],
})
export class ProjectCommentsComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);
  private readonly http = inject(HttpService);
  readonly config = inject(AppConfig);
  private readonly fb = inject(FormBuilder);

  // only admins delete comments
  readonly userRole = UserRole;

  readonly progress = {
    adding: signal(false),
    // comments being removed
    removing: signal(new Set<ProjectComment>()),
  };
  readonly error = signal<DisplayError | null>(null);

  readonly project = input.required<Project>();
  /** The comments, newest first; the next page follows the last one's `_id`. */
  private readonly pager = new CursorPager<ProjectComment>({
    limit: PAGE_SIZE,
    cursorOf: ({ _id }) => _id,
    fetch: (cursor, limit) => {
      const filter = mapTo({ cursor, limit }, ProjectCommentsFilter);
      return this.http
        .get(`projects/${this.project()._id}/comments`, toPlain(filter))
        .pipe(
          delay(UI_DELAY),
          map((arr) =>
            (arr as object[]).map((plain) => toInstance(plain, ProjectComment)),
          ),
        );
    },
    onError: (err) => this.error.set(err),
  });
  readonly comments = this.pager.items;
  readonly loading = this.pager.loading;
  readonly canLoadMore = this.pager.canLoadMore;

  messageControl = this.fb.control<string>(null, [Validators.required]);
  form = this.fb.group({
    message: this.messageControl,
  });

  constructor() {
    // the comments of each routed project, from the first page
    toObservable(this.project)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.pager.reset());
  }

  loadMore() {
    this.pager.loadMore();
  }

  addComment() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    this.progress.adding.set(true);

    const request = toInstance(this.form.getRawValue(), ProjectComment);
    this.http
      .post(`projects/${this.project()._id}/comments`, toPlain(request))
      .pipe(
        delay(UI_DELAY),
        map((obj) => toInstance(obj as object, ProjectComment)),
        finalize(() => this.progress.adding.set(false)),
      )
      .subscribe({
        next: (comment) => {
          this.messageControl.setValue(null);
          this.comments.update((comments) => [comment, ...comments]);
        },
        error: (err) => this.error.set(err),
      });
  }

  confirmRemove(comment: ProjectComment) {
    confirmDelete(
      this.dialogs,
      "Delete comment?",
      "The comment will be deleted. This can't be undone.",
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        // the list may have changed while the dialog was open
        if (this.comments().includes(comment)) {
          this.remove(comment);
        }
      });
  }

  // by the comment, not its index: the list may change meanwhile
  remove(comment: ProjectComment) {
    const { removing } = this.progress;
    removing.update((comments) => new Set(comments).add(comment));

    this.http
      .delete(`projects/${this.project()._id}/comments/${comment._id}`)
      .pipe(
        delay(UI_DELAY),
        finalize(() =>
          removing.update((comments) => {
            const left = new Set(comments);
            left.delete(comment);
            return left;
          }),
        ),
      )
      .subscribe({
        next: () =>
          this.comments.update((comments) =>
            comments.filter((c) => c !== comment),
          ),
        error: (err) => this.error.set(err),
      });
  }
}
