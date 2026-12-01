import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  EventEmitter,
  OnInit,
  Output,
  inject,
} from "@angular/core";
import { FormBuilder, ReactiveFormsModule, Validators } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { TuiAutoFocus } from "@taiga-ui/cdk";
import {
  TuiButton,
  TuiCheckbox,
  TuiIcon,
  TuiInput,
  TuiLabel,
  TuiNotification,
  TuiTextfield,
} from "@taiga-ui/core";
import { TuiButtonLoading, TuiPassword } from "@taiga-ui/kit";
import { delay, finalize, map } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { AppConfig } from "src/models/app-config";
import { DisplayError } from "src/models/errors";
import { User, UserRole } from "src/models/user";
import SCHEMAS from "src/schemas/compiled.json";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";
import { sid } from "src/utils/string";
import { NAME_MAX_LENGTH, displayNameValidator } from "src/utils/user-name";

const { properties } = SCHEMAS.user;

/** The fields as `POST /api/users` and `PATCH /api/users/:_id` take them. */
export type UserRequest = Pick<User, "_id" | "name" | "email" | "roles"> & {
  password?: string;
};

/**
 * The add and edit User dialog: login, name, email, password (only while
 * password login is on) and roles, checked against the patterns of the user
 * schema. The login of a saved user is locked; an empty password keeps the
 * current one, and an empty name keeps the current one (a new user shows the
 * login until a name is set).
 */
@Component({
  selector: "app-edit-user",
  templateUrl: "./edit-user.component.html",
  styleUrls: ["./edit-user.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    ReactiveFormsModule,
    TuiAutoFocus,
    TuiButton,
    TuiButtonLoading,
    TuiCheckbox,
    TuiIcon,
    ...TuiInput,
    TuiLabel,
    TuiNotification,
    TuiPassword,
    ...TuiTextfield,
  ],
})
export class EditUserComponent implements OnInit {
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly http = inject(HttpService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly cd = inject(ChangeDetectorRef);

  /** Passwords are set only while password login is on. */
  readonly passwordEnabled =
    !!inject(AppConfig).ui?.features?.includes("password_auth");

  readonly roles = [UserRole.admin, UserRole.engineer];

  private _user: User | null = null;

  progress = { saving: false };
  error: DisplayError | null = null;

  readonly form = this.fb.group({
    _id: this.fb.control("", [
      Validators.required,
      Validators.pattern(properties._id.pattern),
    ]),
    name: this.fb.control("", [
      Validators.maxLength(NAME_MAX_LENGTH),
      displayNameValidator,
    ]),
    email: this.fb.control("", [
      Validators.required,
      Validators.pattern(properties.email.pattern),
    ]),
    password: this.fb.control("", [
      Validators.pattern(properties.password.pattern),
    ]),
    roles: this.fb.group({
      [UserRole.admin]: this.fb.control(false),
      [UserRole.engineer]: this.fb.control(false),
    }),
  });

  set user(user: User | null) {
    this._user = user;
    const { _id, password, roles } = this.form.controls;
    if (user) {
      _id.disable();
      password.removeValidators(Validators.required);
      this.form.patchValue({
        _id: user._id,
        name: user.name ?? "",
        email: user.email ?? "",
        roles: {
          [UserRole.admin]: !!user.roles?.includes(UserRole.admin),
          [UserRole.engineer]: !!user.roles?.includes(UserRole.engineer),
        },
      });
    } else {
      _id.enable();
      if (this.passwordEnabled) {
        password.addValidators(Validators.required);
      }
      roles.reset();
    }
    password.updateValueAndValidity();
  }

  get user() {
    return this._user;
  }

  @Output()
  added = new EventEmitter<User>();

  @Output()
  saved = new EventEmitter<User>();

  ngOnInit(): void {
    this.route.data.subscribe(({ user }) => (this.user = user ?? null));
  }

  /** Whether the control was touched and fails its checks. */
  invalid(name: "_id" | "name" | "email" | "password") {
    const control = this.form.controls[name];
    return control.touched && control.invalid;
  }

  cancel() {
    this.router.navigate([".."], { relativeTo: this.route });
  }

  generatePassword() {
    const { password } = this.form.controls;
    password.setValue(sid());
    password.markAsTouched();
  }

  /**
   * The request body: the checked roles, and the name and password only when
   * typed.
   */
  request(): UserRequest {
    const { _id, name, email, password, roles } = this.form.getRawValue();
    const trimmed = name.trim();
    return {
      _id,
      ...(trimmed ? { name: trimmed } : {}),
      email,
      ...(this.passwordEnabled && !!password ? { password } : {}),
      roles: this.roles.filter((role) => roles[role]),
    };
  }

  save() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    this.error = null;
    this.progress.saving = true;
    this.cd.detectChanges();

    const request = this.request();
    (this.user
      ? this.http.patch(`users/${this.user._id}`, request)
      : this.http.post("users", request)
    )
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.saving = false;
          this.cd.detectChanges();
        }),
        map((json) => toInstance(json as object, User)),
      )
      .subscribe({
        next: (user) => {
          if (this.user) {
            this.saved.emit(user);
          } else {
            this.added.emit(user);
          }
        },
        error: (err: DisplayError) => {
          this.error = err;
          this.cd.detectChanges();
        },
      });
  }
}
