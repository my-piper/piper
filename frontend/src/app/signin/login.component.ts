import { Component, OnInit, output, signal, inject } from "@angular/core";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { delay, finalize, map } from "rxjs";
import { ENV_MODE } from "src/consts/env";
import { AppConfig } from "src/models/app-config";
import { Authorization } from "src/models/authorisation";
import { AppError } from "src/models/errors";
import { UserCredentials } from "src/models/user-credentials";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { ssoErrorMessage } from "src/consts/sso";
import { toInstance, toPlain } from "src/utils/models";
import { RETURN_URL_PARAM, safeReturnUrl } from "src/utils/login-redirect";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { SelectThemeComponent } from "../select-theme/select-theme.component";
import {
  TuiButton,
  TuiIcon,
  TuiDropdown,
  TuiInput,
  TuiHint,
} from "@taiga-ui/core";
import { TuiPassword, TuiButtonLoading } from "@taiga-ui/kit";
import { IncludesPipe } from "src/pipes/includes.pipe";

@Component({
  selector: "app-login",
  templateUrl: "./login.component.html",
  styleUrls: ["./login.component.scss"],
  imports: [
    ErrorDialogComponent,
    SelectThemeComponent,
    TuiButton,
    ReactiveFormsModule,
    TuiIcon,
    TuiPassword,
    RouterLink,
    TuiButtonLoading,
    IncludesPipe,
    TuiDropdown,
    TuiInput,
    TuiHint,
  ],
})
export class LoginComponent implements OnInit {
  public readonly config = inject(AppConfig);
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly loggingIn = signal(false);
  readonly error = signal<AppError | null>(null);

  readonly logged = output();

  identityControl = this.fb.control<string | null>(null, [
    Validators.required,
    Validators.email,
  ]);
  form = this.fb.group({
    identity: this.identityControl,
    password: this.fb.control<string | null>(null, [Validators.required]),
  });

  /** Password login is off when admins allow single sign-on only. */
  get passwordLogin(): boolean {
    return !!this.config.ui?.features?.includes("password_auth");
  }

  get ssoLabel(): string {
    return this.config.ui?.oidcLabel || "SSO";
  }

  ngOnInit() {
    // Single sign-on failures come back as `?error=<code>`.
    const code = this.route.snapshot.queryParamMap.get("error");
    if (code?.startsWith("sso_")) {
      this.error.set(new AppError(ssoErrorMessage(code, this.ssoLabel)));
    }

    if (ENV_MODE == "development") {
      this.form.patchValue(
        {
          identity: "admin@piper.my",
          password: "",
        },
        { emitEvent: false },
      );
    }
  }

  login() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    this.loggingIn.set(true);

    const request = new UserCredentials(this.form.getRawValue());
    this.http
      .post("login", toPlain(request))
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.loggingIn.set(false)),
        map((json) => toInstance(json as object, Authorization)),
      )
      .subscribe({
        next: (authorization) => {
          this.config.authorization = authorization;
          const returnUrl =
            this.route.snapshot.queryParamMap.get(RETURN_URL_PARAM);
          this.router.navigateByUrl(safeReturnUrl(returnUrl) ?? "/projects");
        },
        error: (err) => this.error.set(err),
      });
  }
}
