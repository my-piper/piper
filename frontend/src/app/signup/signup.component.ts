import { Component, OnInit, output, signal, inject } from "@angular/core";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import { Router, RouterLink } from "@angular/router";
import { plainToInstance } from "class-transformer";
import { delay, finalize, map } from "rxjs";
import { ENV_MODE } from "src/consts/env";
import { AppConfig } from "src/models/app-config";
import { Authorization } from "src/models/authorisation";
import { AppError } from "src/models/errors";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { mapTo, toPlain } from "src/utils/models";
import { NAME_MAX_LENGTH, NAME_VALIDATORS } from "src/utils/user-name";
import { ConfirmEmailRequest, SignupRequest } from "./models";
import {
  TuiButton,
  TuiDialog,
  TuiIcon,
  TuiDropdown,
  TuiInput,
  TuiError,
  TuiHint,
} from "@taiga-ui/core";
import { TuiButtonLoading, TuiPassword } from "@taiga-ui/kit";
import { NgTemplateOutlet } from "@angular/common";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { SelectThemeComponent } from "../select-theme/select-theme.component";
import { NgHcaptchaModule } from "ng-hcaptcha";

@Component({
  selector: "app-signup",
  templateUrl: "./signup.component.html",
  styleUrls: ["./signup.component.scss"],
  imports: [
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiDialog,
    NgTemplateOutlet,
    ErrorDialogComponent,
    SelectThemeComponent,
    TuiIcon,
    TuiPassword,
    NgHcaptchaModule,
    RouterLink,
    TuiDropdown,
    TuiInput,
    TuiError,
    TuiHint,
  ],
})
export class SigupComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpService);
  public readonly config = inject(AppConfig);
  private readonly router = inject(Router);

  readonly confirming = signal(false);
  readonly signingUp = signal(false);
  readonly error = signal<AppError | null>(null);

  /** The dialog asking for the code from the confirmation email. */
  readonly confirmOpen = signal(false);

  readonly logged = output();

  emailControl = this.fb.control<string | null>(null, [
    Validators.required,
    Validators.email,
  ]);
  nameControl = this.fb.control<string | null>(null, NAME_VALIDATORS);
  sendPasswordControl = this.fb.control<boolean>(true);
  passwordControl = this.fb.control<string | null>(null, []);
  form = this.fb.group({
    email: this.emailControl,
    name: this.nameControl,
    sendPassword: this.sendPasswordControl,
    password: this.passwordControl,
    captcha: [null],
    code: [null],
  });

  ngOnInit() {
    if (ENV_MODE == "development") {
      this.form.patchValue(
        {
          email: "test@test.com",
          password: "",
        },
        { emitEvent: false },
      );
    }

    this.emailControl.valueChanges.subscribe((email) => {
      if (email) {
        const [local] = email.split("@");
        // suggested until the user types a name of their own
        if (local && !this.nameControl.dirty) {
          this.nameControl.setValue(local.slice(0, NAME_MAX_LENGTH));
        }
      }
    });

    this.sendPasswordControl.valueChanges.subscribe((send) => {
      this.passwordControl.setValidators(send ? [] : [Validators.required]);
      this.passwordControl.updateValueAndValidity();
    });
  }

  confirm() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    this.confirming.set(true);

    const request = mapTo(this.form.getRawValue(), ConfirmEmailRequest);
    this.http
      .post("signup/confirm", toPlain(request), { responseType: "text" })
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.confirming.set(false)),
      )
      .subscribe({
        next: () => this.confirmOpen.set(true),
        error: (err) => this.error.set(err),
      });
  }

  login() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    this.signingUp.set(true);

    const raw = this.form.getRawValue();
    const request = mapTo({ ...raw, name: raw.name?.trim() }, SignupRequest);
    this.http
      .post("signup", toPlain(request))
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.signingUp.set(false)),
        map((json) => plainToInstance(Authorization, json as object)),
      )
      .subscribe({
        next: (authorization) => {
          this.config.authorization = authorization;
          this.router.navigate(["/projects"]);
        },
        error: (err) => this.error.set(err),
      });
  }
}
