import {
  Component,
  inject,
  output,
  signal,
  computed,
  input,
} from "@angular/core";
import { routeStream, routeObject } from "src/app/utils/route";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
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
import { SavingContent } from "src/app/routed-dialog/routed-dialog.component";
import { sid } from "src/utils/string";
import { NAME_MAX_LENGTH, displayNameValidator } from "src/utils/user-name";

const { properties } = SCHEMAS.user;

/** The fields as `POST /api/users` and `PATCH /api/users/:_id` take them. */
export type UserRequest = Pick<User, "name" | "email" | "roles"> & {
  _id?: string;
  password?: string;
};

/**
 * The add and edit User dialog: name, email, password (only while password
 * login is on) and roles, checked against the patterns of the user schema. A
 * new user gets an opaque ID from the backend; an empty password keeps the
 * current one, and an empty name keeps the current one (a new user starts
 * with their email's local part).
 */
@Component({
  selector: "app-edit-user",
  templateUrl: "./edit-user.component.html",
  styleUrls: ["./edit-user.component.scss"],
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
export class EditUserComponent implements SavingContent {
  // route params and resolved data (#712)
  protected readonly routedUser = input<User | undefined, unknown>(undefined, {
    alias: "user",
    transform: routeObject<User>,
  });
  /** The routed data as a stream, like `ActivatedRoute.data`. */
  private readonly routeData = routeStream(
    computed(() => ({ user: this.routedUser() })),
  );

  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly http = inject(HttpService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  /** Passwords are set only while password login is on. */
  readonly passwordEnabled =
    !!inject(AppConfig).ui?.features?.includes("password_auth");

  readonly roles = [UserRole.admin, UserRole.editor];

  /** The edited user; null while adding one. */
  readonly user = signal<User | null>(null);
  readonly saving = signal(false);
  readonly error = signal<DisplayError | null>(null);

  /** For the routed dialog, which keeps itself open on Esc while saving. */
  get progress() {
    return { saving: this.saving() };
  }

  readonly form = this.fb.group({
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
      [UserRole.editor]: this.fb.control(false),
    }),
  });

  constructor() {
    this.routeData
      .pipe(takeUntilDestroyed())
      .subscribe(({ user }) => this.setUser(user ?? null));
  }

  private setUser(user: User | null) {
    this.user.set(user);
    const { password, roles } = this.form.controls;
    if (user) {
      password.removeValidators(Validators.required);
      this.form.patchValue({
        name: user.name ?? "",
        email: user.email ?? "",
        roles: {
          [UserRole.admin]: !!user.roles?.includes(UserRole.admin),
          [UserRole.editor]: !!user.roles?.includes(UserRole.editor),
        },
      });
    } else {
      if (this.passwordEnabled) {
        password.addValidators(Validators.required);
      }
      roles.reset();
    }
    password.updateValueAndValidity();
  }

  readonly added = output<User>();

  readonly saved = output<User>();

  /** Whether the control was touched and fails its checks. */
  invalid(name: "name" | "email" | "password") {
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
    const { name, email, password, roles } = this.form.getRawValue();
    const trimmed = name.trim();
    const user = this.user();
    return {
      // a new user gets an opaque ID from the backend
      ...(user ? { _id: user._id } : {}),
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

    this.error.set(null);
    this.saving.set(true);

    const user = this.user();
    const request = this.request();
    (user
      ? this.http.patch(`users/${user._id}`, request)
      : this.http.post("users", request)
    )
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.saving.set(false)),
        map((json) => toInstance(json as object, User)),
      )
      .subscribe({
        next: (stored) => {
          if (user) {
            this.saved.emit(stored);
          } else {
            this.added.emit(stored);
          }
        },
        error: (err: DisplayError) => this.error.set(err),
      });
  }
}
