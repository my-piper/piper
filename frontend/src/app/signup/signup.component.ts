import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  OnInit,
  Output,
  ChangeDetectionStrategy,
} from "@angular/core";
import { FormBuilder, Validators } from "@angular/forms";
import { Router } from "@angular/router";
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

@Component({
  selector: "app-signup",
  templateUrl: "./signup.component.html",
  styleUrls: ["./signup.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class SigupComponent implements OnInit {
  progress = { confirmation: false, signup: false };
  error!: AppError;

  state = { confirm: false };

  @Output()
  logged = new EventEmitter();

  emailControl = this.fb.control<string | null>(null, [
    Validators.required,
    Validators.email,
  ]);
  loginControl = this.fb.control<string | null>(null, [Validators.required]);
  nameControl = this.fb.control<string | null>(null, NAME_VALIDATORS);
  sendPasswordControl = this.fb.control<boolean>(true);
  passwordControl = this.fb.control<string | null>(null, []);
  form = this.fb.group({
    email: this.emailControl,
    login: this.loginControl,
    name: this.nameControl,
    sendPassword: this.sendPasswordControl,
    password: this.passwordControl,
    captcha: [null],
    code: [null],
  });

  constructor(
    private fb: FormBuilder,
    private http: HttpService,
    public config: AppConfig,
    private router: Router,
    private cd: ChangeDetectorRef,
  ) {}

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
        const [login] = email.split("@");
        if (login) {
          this.loginControl.setValue(login.slice(0, 14));
          // suggested until the user types a name of their own
          if (!this.nameControl.dirty) {
            this.nameControl.setValue(login.slice(0, NAME_MAX_LENGTH));
          }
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

    this.progress.confirmation = true;
    this.cd.detectChanges();

    const request = mapTo(this.form.getRawValue(), ConfirmEmailRequest);
    this.http
      .post("signup/confirm", toPlain(request), { responseType: "text" })
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.confirmation = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: () => (this.state.confirm = true),
        error: (err) => (this.error = err),
      });
  }

  login() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    this.progress.signup = true;
    this.cd.detectChanges();

    const raw = this.form.getRawValue();
    const request = mapTo({ ...raw, name: raw.name?.trim() }, SignupRequest);
    this.http
      .post("signup", toPlain(request))
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.signup = false;
          this.cd.detectChanges();
        }),
        map((json) => plainToInstance(Authorization, json as object)),
      )
      .subscribe({
        next: (authorization) => {
          this.config.authorization = authorization;
          this.router.navigate(["/projects"]);
        },
        error: (err) => (this.error = err),
      });
  }
}
