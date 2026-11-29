import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  OnInit,
  Output,
  ChangeDetectionStrategy,
  inject,
} from "@angular/core";
import { FormBuilder } from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import { delay, finalize, map } from "rxjs";
import { AppConfig } from "src/models/app-config";
import { AppError } from "src/models/errors";
import { User, UserRole } from "src/models/user";
import SCHEMAS from "src/schemas/compiled.json";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { sid } from "src/utils/string";
import { toInstance } from "src/utils/models";

type ObjectSchema = { properties: Record<string, unknown> };

/** The user schema without `password`: nobody signs in with one while it is off. */
function withoutPassword<T extends ObjectSchema>(schema: T): T {
  const { password: _password, ...properties } = schema.properties;
  return { ...schema, properties };
}

@Component({
  selector: "app-edit-user",
  templateUrl: "./edit-user.component.html",
  styleUrls: ["./edit-user.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class EditUserComponent implements OnInit {
  /** Passwords are set only while password login is on. */
  readonly passwordEnabled =
    !!inject(AppConfig).ui?.features?.includes("password_auth");
  readonly schema = this.passwordEnabled
    ? SCHEMAS.user
    : withoutPassword(SCHEMAS.user);
  userRole = UserRole;

  private _user: User;

  progress = { saving: false };
  error!: AppError;

  set user(user: User) {
    this._user = user;
    if (user) {
      this.form.patchValue({ user });
    }
  }

  get user() {
    return this._user;
  }

  @Output()
  added = new EventEmitter<User>();

  @Output()
  saved = new EventEmitter<User>();

  form = this.fb.group({
    user: this.fb.control<Partial<User>>({}),
  });

  constructor(
    private fb: FormBuilder,
    private http: HttpService,
    private route: ActivatedRoute,
    private router: Router,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.route.data.subscribe(({ user }) => (this.user = user));
  }

  cancel() {
    this.router.navigate([".."], { relativeTo: this.route });
  }

  generatePassword() {
    const { user } = this.form.getRawValue();
    if (!this.passwordEnabled || !!this.user || !!user.password) {
      return;
    }

    this.form.patchValue({ user: { ...user, password: sid() } });
  }

  save() {
    this.form.markAllAsTouched();
    if (!this.form.valid) {
      return;
    }

    this.progress.saving = true;
    this.cd.detectChanges();

    (() => {
      if (!this.user) {
        const { user } = this.form.getRawValue();
        return this.http.post("users", user);
      } else {
        const { user } = this.form.getRawValue();
        return this.http.patch(`users/${this.user._id}`, user);
      }
    })()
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
        error: (err) => (this.error = err),
      });
  }
}
