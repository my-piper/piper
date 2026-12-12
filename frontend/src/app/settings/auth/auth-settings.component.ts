import { DatePipe } from "@angular/common";
import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, FormControl, ReactiveFormsModule } from "@angular/forms";
import {
  TuiButton,
  TuiDialogService,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiLoader,
  TuiNotification,
  TuiTextfield,
} from "@taiga-ui/core";
import {
  TUI_CONFIRM,
  TuiButtonLoading,
  TuiCopy,
  TuiPassword,
  TuiSwitch,
  type TuiConfirmData,
} from "@taiga-ui/kit";
import escape from "lodash/escape";
import { delay, filter, finalize } from "rxjs";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { UI_DELAY } from "src/consts/ui";
import { DataError, DisplayError } from "src/models/errors";
import {
  AUTH_SETTINGS_ERROR_CODES,
  AuthSettingsErrorCode,
  AuthSettingsUpdate,
  AuthSettingsView,
  SETTINGS_CHANGED_BY_CLI,
  SETTINGS_CHANGED_BY_ENV,
  SsoConnectionResult,
  SsoConnectionTest,
  SsoSettingsUpdate,
} from "src/models/settings";
import { User } from "src/models/user";
import { SettingsService } from "src/services/settings.service";

/** "1 user", "3 users". */
function users(count: number): string {
  return count === 1
    ? $localize`:@@label.one_user:1 user`
    : $localize`:@@label.n_users:${count}:count: users`;
}

/** A refusal's code when `PUT /api/settings/auth` refused the change. */
function refusalCode(err: unknown): AuthSettingsErrorCode | null {
  if (!(err instanceof DataError)) {
    return null;
  }
  const code = (err.details as { code?: string } | undefined)?.code;
  return AUTH_SETTINGS_ERROR_CODES.find((known) => known === code) ?? null;
}

/** What to do about a refusal, when the backend sent no message. */
const REFUSALS: Record<AuthSettingsErrorCode, string> = {
  no_sign_in_method: $localize`:@@message.auth_no_sign_in_method:Keep password sign-in or single sign-on turned on.`,
  admin_without_sso: $localize`:@@message.auth_admin_without_sso:Connect single sign-on to your account before turning password sign-in off.`,
  sso_incomplete: $localize`:@@message.auth_sso_incomplete:Single sign-on needs an issuer, a client ID and a client secret.`,
  sso_discovery_failed: $localize`:@@message.auth_sso_discovery_failed:The provider could not be reached. Check the issuer and the client.`,
};

/**
 * The Authentication section of the admin Settings page (ADR 0014): how
 * users sign in, with the single sign-on client. The client secret is
 * write-only; saving warns how many users a change would lock out.
 */
@Component({
  selector: "app-auth-settings",
  templateUrl: "./auth-settings.component.html",
  styleUrls: ["./auth-settings.component.scss"],
  imports: [
    DatePipe,
    ReactiveFormsModule,
    ErrorDialogComponent,
    TuiButton,
    TuiButtonLoading,
    TuiCopy,
    TuiIcon,
    TuiInput,
    TuiLabel,
    TuiLoader,
    TuiNotification,
    TuiPassword,
    TuiSwitch,
    TuiTextfield,
  ],
})
export class AuthSettingsComponent implements OnInit {
  private readonly settingsService = inject(SettingsService);
  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder).nonNullable;

  readonly form = this.fb.group({
    password: this.fb.control(true),
    signup: this.fb.control(false),
    ssoCreateAccounts: this.fb.control(true),
    sso: this.fb.group({
      enabled: this.fb.control(false),
      issuer: this.fb.control(""),
      clientId: this.fb.control(""),
      label: this.fb.control(""),
      clientSecret: this.fb.control(""),
    }),
  });
  /** Read-only; a control so the copy icon sees its value. */
  readonly redirectUri = new FormControl("", { nonNullable: true });

  /** The settings as stored. */
  readonly settings = signal<AuthSettingsView | null>(null);
  /** The stored secret is being replaced by a new one. */
  readonly replacingSecret = signal(false);
  readonly progress = signal({ loading: false, saving: false, testing: false });
  /** Why the backend refused the last save. */
  readonly refusal = signal<string | null>(null);
  readonly connection = signal<SsoConnectionResult | null>(null);
  readonly error = signal<DisplayError | null>(null);

  readonly ssoLabel = computed(() => this.settings()?.sso.label || "SSO");
  /** Whether the secret field shows: none is stored, or it is being replaced. */
  readonly secretEditable = computed(
    () => !this.settings()?.sso.clientSecretSet || this.replacingSecret(),
  );

  ngOnInit() {
    // Self-signup works only while password sign-in is on.
    this.form.controls.password.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((password) => this.lockSignup(password));
    this.load();
  }

  private lockSignup(password: boolean) {
    const { signup } = this.form.controls;
    if (password) {
      signup.enable({ emitEvent: false });
    } else {
      signup.disable({ emitEvent: false });
    }
  }

  private load() {
    this.progress.update((p) => ({ ...p, loading: true }));
    this.settingsService
      .getAuth()
      .pipe(
        finalize(() => this.progress.update((p) => ({ ...p, loading: false }))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (settings) => this.build(settings),
        error: (err: DisplayError) => this.error.set(err),
      });
  }

  private build(settings: AuthSettingsView) {
    this.settings.set(settings);
    this.replacingSecret.set(false);
    this.form.reset({
      password: settings.password,
      signup: settings.signup,
      ssoCreateAccounts: settings.ssoCreateAccounts,
      sso: {
        enabled: settings.sso.enabled,
        issuer: settings.sso.issuer,
        clientId: settings.sso.clientId,
        label: settings.sso.label,
        clientSecret: "",
      },
    });
    this.lockSignup(settings.password);
    this.redirectUri.setValue(settings.redirectUri);
  }

  /** Who changed the settings last: an admin, the CLI or the env seed. */
  changedBy(updatedBy: User | undefined): string {
    switch (updatedBy?._id) {
      case SETTINGS_CHANGED_BY_CLI:
        return $localize`:@@label.settings_changed_by_cli:the command line`;
      case SETTINGS_CHANGED_BY_ENV:
        return $localize`:@@label.settings_changed_by_env:the environment variables`;
      default:
        return (
          updatedBy?.name ||
          $localize`:@@label.settings_changed_by_deleted:a deleted user`
        );
    }
  }

  replaceSecret() {
    this.replacingSecret.set(true);
  }

  keepSecret() {
    this.replacingSecret.set(false);
    this.form.controls.sso.controls.clientSecret.reset("");
  }

  testConnection() {
    const { issuer, clientId, clientSecret } =
      this.form.controls.sso.getRawValue();
    this.connection.set(null);
    this.progress.update((p) => ({ ...p, testing: true }));
    this.settingsService
      .testConnection(
        new SsoConnectionTest({
          issuer,
          clientId,
          ...(clientSecret ? { clientSecret } : {}),
        }),
      )
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.update((p) => ({ ...p, testing: false }))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => this.connection.set(result),
        error: (err: DisplayError) => this.error.set(err),
      });
  }

  /** The users a save would lock out or disconnect, one line per change. */
  lockoutWarnings(): string[] {
    const current = this.settings();
    if (!current) {
      return [];
    }
    const next = this.form.getRawValue();
    const { ssoOnly, passwordOnly, ssoLinked } = current.lockout;
    const label = this.ssoLabel();
    const warnings: string[] = [];
    if (current.sso.enabled && !next.sso.enabled && ssoOnly > 0) {
      warnings.push(
        $localize`:@@message.lockout_sso_off:${users(ssoOnly)}:users: sign in only with ${label}:label: and will no longer be able to sign in.`,
      );
    }
    if (current.password && !next.password && passwordOnly > 0) {
      warnings.push(
        $localize`:@@message.lockout_password_off:${users(passwordOnly)}:users: sign in only with a password and will no longer be able to sign in.`,
      );
    }
    const issuerChanged =
      !!current.sso.issuer && next.sso.issuer.trim() !== current.sso.issuer;
    if (issuerChanged && ssoLinked > 0) {
      warnings.push(
        $localize`:@@message.lockout_issuer_changed:${users(ssoLinked)}:users: connected to the current issuer must connect their ${label}:label: account again.`,
      );
      if (ssoOnly > 0) {
        warnings.push(
          $localize`:@@message.lockout_issuer_sso_only:${users(ssoOnly)}:users: of them have no password and can no longer sign in on their own.`,
        );
      }
    }
    return warnings;
  }

  save() {
    const warnings = this.lockoutWarnings();
    if (warnings.length === 0) {
      this.store();
      return;
    }

    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: $localize`:@@label.confirm_auth_settings:Save sign-in settings?`,
        size: "s",
        data: {
          // TUI_CONFIRM binds content to innerHTML, and the SSO label in
          // the lines is admin input: escape every line.
          content: warnings.map((line) => `<p>${escape(line)}</p>`).join(""),
          yes: $localize`:@@action.save:Save`,
          no: $localize`:@@action.cancel:Cancel`,
          appearance: ["primary-destructive", "flat-grayscale"],
        } satisfies TuiConfirmData,
      })
      .pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.store());
  }

  private store() {
    const { password, signup, ssoCreateAccounts, sso } =
      this.form.getRawValue();
    const { clientSecret, ...client } = sso;
    const request = new AuthSettingsUpdate({
      password,
      signup,
      ssoCreateAccounts,
      sso: new SsoSettingsUpdate({
        ...client,
        // left out keeps the stored secret
        ...(this.secretEditable() && clientSecret ? { clientSecret } : {}),
      }),
    });

    this.refusal.set(null);
    this.progress.update((p) => ({ ...p, saving: true }));
    this.settingsService
      .updateAuth(request)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.progress.update((p) => ({ ...p, saving: false }))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (settings) => {
          this.connection.set(null);
          this.build(settings);
        },
        error: (err: DisplayError) => {
          const code = refusalCode(err);
          if (code) {
            this.refusal.set(err.message || REFUSALS[code]);
          } else {
            this.error.set(err);
          }
        },
      });
  }
}
