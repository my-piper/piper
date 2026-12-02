import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { DatePipe } from "@angular/common";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { TuiTable } from "@taiga-ui/addon-table";
import {
  TuiButton,
  TuiDialogService,
  TuiError,
  TuiHint,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
} from "@taiga-ui/core";
import { TuiButtonLoading, TuiSegmented, TuiTextarea } from "@taiga-ui/kit";
import escape from "lodash/escape";
import { delay, finalize } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import {
  API_TOKEN_LIFETIMES,
  API_TOKEN_NAME_MAX,
  ApiToken,
  ApiTokenRequest,
  DEFAULT_API_TOKEN_LIFETIME,
  expiryOf,
} from "src/models/api-token";
import { DisplayError } from "src/models/errors";
import { ApiTokensService } from "src/services/api-tokens.service";
import { confirmDelete } from "src/utils/confirm-delete";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";

type Lifetime = (typeof API_TOKEN_LIFETIMES)[number];

/**
 * The signed-in user's API Tokens: a list with revoke, and a form that
 * creates one and shows its secret once.
 */
@Component({
  selector: "app-api-tokens",
  templateUrl: "./api-tokens.component.html",
  styleUrls: ["./api-tokens.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ErrorDialogComponent,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    ...TuiHint,
    TuiIcon,
    ...TuiInput,
    TuiLabel,
    TuiLoader,
    ...TuiNotification,
    TuiSegmented,
    ...TuiTable,
    ...TuiTextarea,
    ...TuiTextfield,
  ],
})
export class ApiTokensComponent implements OnInit {
  private readonly tokensService = inject(ApiTokensService);
  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);

  readonly lifetimes = API_TOKEN_LIFETIMES;

  readonly tokens = signal<ApiToken[]>([]);
  /** The token just created, shown until the page is left. */
  readonly created = signal<ApiToken | null>(null);
  readonly progress = signal({
    loading: false,
    creating: false,
    revoking: false,
  });
  readonly error = signal<DisplayError | null>(null);

  readonly form = this.fb.group({
    name: this.fb.control("", [
      Validators.required,
      Validators.pattern(/\S/),
      Validators.maxLength(API_TOKEN_NAME_MAX),
    ]),
    lifetime: this.fb.control<Lifetime>(DEFAULT_API_TOKEN_LIFETIME, {
      nonNullable: true,
    }),
  });

  ngOnInit() {
    this.load();
  }

  private load() {
    this.progress.update((p) => ({ ...p, loading: true }));

    this.tokensService
      .list()
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.update((p) => ({ ...p, loading: false }))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (tokens) => this.tokens.set(tokens),
        error: (err: DisplayError) => this.error.set(err),
      });
  }

  create() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    const { name, lifetime } = this.form.getRawValue();
    const request = new ApiTokenRequest({
      name: name!.trim(),
      expiresAt: expiryOf(lifetime.days),
    });
    this.progress.update((p) => ({ ...p, creating: true }));

    this.tokensService
      .create(request)
      .pipe(
        delay(UI_DELAY),
        finalize(() =>
          this.progress.update((p) => ({ ...p, creating: false })),
        ),
      )
      .subscribe({
        next: (token) => {
          this.created.set(token);
          this.tokens.update((tokens) => [token, ...tokens]);
          this.form.reset();
        },
        error: (err: DisplayError) => this.error.set(err),
      });
  }

  confirmRevoke(token: ApiToken) {
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_revoke_api_token_label:Revoke API token?`,
      $localize`:@@message.confirm_revoke_api_token:Token «${escape(token.name)}:name:» stops working at once. Anything that uses it will be refused.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.revoke(token));
  }

  private revoke({ _id }: ApiToken) {
    this.progress.update((p) => ({ ...p, revoking: true }));

    this.tokensService
      .revoke(_id)
      .pipe(
        delay(UI_DELAY),
        finalize(() =>
          this.progress.update((p) => ({ ...p, revoking: false })),
        ),
      )
      .subscribe({
        next: () => {
          this.tokens.update((tokens) => tokens.filter((t) => t._id !== _id));
          if (this.created()?._id === _id) {
            this.created.set(null);
          }
        },
        error: (err: DisplayError) => this.error.set(err),
      });
  }
}
