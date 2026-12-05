import {
  Component,
  ChangeDetectionStrategy,
  DestroyRef,
  OnInit,
  inject,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import {
  TuiDialogService,
  TuiButton,
  TuiDropdown,
  TuiHint,
} from "@taiga-ui/core";
import { last } from "lodash";
import { delay, finalize, map } from "rxjs";
import { AppConfig } from "src/models/app-config";
import { AppError } from "src/models/errors";
import {
  Project,
  ProjectComment,
  ProjectCommentsFilter,
} from "src/models/project";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { confirmDelete } from "src/utils/confirm-delete";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { TuiButtonLoading, TuiTextarea } from "@taiga-ui/kit";
import { WaIntersectionObserver } from "@ng-web-apis/intersection-observer";
import { AsyncPipe, DatePipe } from "@angular/common";
import { TimePassedPipe } from "src/pipes/time-passed.pipe";
import { UserNamePipe } from "../../pipes/user-name";
import { MarkdownPipe } from "src/pipes/markdown";

@Component({
  selector: "app-project-comments",
  templateUrl: "./project-comments.component.html",
  styleUrls: ["./project-comments.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    AsyncPipe,
    DatePipe,
    TimePassedPipe,
    UserNamePipe,
    MarkdownPipe,
    TuiDropdown,
    TuiTextarea,
    TuiHint,
    WaIntersectionObserver,
  ],
})
export class ProjectCommentsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialogs = inject(TuiDialogService);

  readonly progress = {
    loading: signal(false),
    adding: signal(false),
    // comments being removed
    removing: signal(new Set<ProjectComment>()),
  };
  readonly error = signal<AppError | null>(null);

  project!: Project;
  readonly chunk = signal<ProjectComment[]>([]);
  readonly comments = signal<ProjectComment[]>([]);

  messageControl = this.fb.control<string>(null, [Validators.required]);
  form = this.fb.group({
    message: this.messageControl,
  });

  constructor(
    private http: HttpService,
    public config: AppConfig,
    private route: ActivatedRoute,
    private fb: FormBuilder,
  ) {}

  ngOnInit() {
    this.route.data
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ project }) => {
        this.project = project;
        this.loadComments();
      });
  }

  // not a resource: pages are appended by cursor and added comments are put
  // in front, which a resource's single value doesn't model
  private loadComments(cursor?: string) {
    this.progress.loading.set(true);

    const filter = mapTo({ cursor }, ProjectCommentsFilter);
    this.http
      .get(`projects/${this.project._id}/comments`, toPlain(filter))
      .pipe(
        delay(UI_DELAY),
        map((arr) =>
          (arr as object[]).map((plain) => toInstance(plain, ProjectComment)),
        ),
        finalize(() => this.progress.loading.set(false)),
      )
      .subscribe({
        next: (comments) => {
          this.chunk.set(comments);
          this.comments.update((loaded) => [...loaded, ...comments]);
        },
        error: (err) => this.error.set(err),
      });
  }

  loadMore() {
    const comment = last(this.comments());
    if (comment) {
      this.loadComments(comment._id);
    }
  }

  addComment() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    this.progress.adding.set(true);

    const request = toInstance(this.form.getRawValue(), ProjectComment);
    this.http
      .post(`projects/${this.project._id}/comments`, toPlain(request))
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
      $localize`:@@message.confirm_delete_comment_label:Delete comment?`,
      $localize`:@@message.confirm_delete_comment:The comment will be deleted. This can't be undone.`,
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
      .delete(`projects/${this.project._id}/comments/${comment._id}`)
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
