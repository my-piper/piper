import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router, RouterLink } from "@angular/router";
import { filter, startWith } from "rxjs";
import { SSO_LINKED, ssoErrorMessage } from "src/consts/sso";
import { AppError } from "src/models/errors";
import { AppConfig } from "src/models/app-config";
import { MeManager } from "src/services/me.service";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import {
  TuiDialog,
  TuiIcon,
  TuiButton,
  TuiDataList,
  TuiDropdown,
} from "@taiga-ui/core";
import { ConnectedAccountsComponent } from "../connected-accounts/connected-accounts.component";
import { ChangeNameComponent } from "../change-name/change-name.component";
import { ChangePasswordComponent } from "../change-password/change-password.component";
import { UserNamePipe } from "../../pipes/user-name";

@Component({
  selector: "app-me-user",
  templateUrl: "./me-user.component.html",
  styleUrls: ["./me-user.component.scss"],
  imports: [
    ErrorDialogComponent,
    TuiDialog,
    ConnectedAccountsComponent,
    ChangeNameComponent,
    ChangePasswordComponent,
    TuiIcon,
    RouterLink,
    TuiButton,
    UserNamePipe,
    TuiDataList,
    TuiDropdown,
  ],
})
export class MeUserComponent implements OnInit {
  private readonly me = inject(MeManager);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  readonly config = inject(AppConfig);

  readonly menuOpen = signal(false);
  readonly accountsOpen = signal(false);
  readonly passwordOpen = signal(false);
  readonly nameOpen = signal(false);
  readonly ssoError = signal<AppError | null>(null);
  readonly nameLabel = $localize`:@@action.change_name:Change name`;
  readonly connectedAccountsLabel = $localize`:@@label.connected_accounts:Connected accounts`;

  /** The signed-in user. */
  readonly user = this.me.current;

  /** Changing a password is refused while password login is off. */
  readonly passwordEnabled =
    !!this.config.ui?.features?.includes("password_auth");

  readonly ssoEnabled = !!this.config.ui?.features?.includes("oidc_auth");

  /** Users who signed up through SSO set a password instead of changing it. */
  readonly settingPassword = computed(() => this.user()?.hasPassword === false);

  /** Title of the password dialog. */
  readonly passwordLabel = computed(() =>
    this.settingPassword()
      ? $localize`:@@label.set_password:Set password`
      : $localize`:@@label.change_password:Change password`,
  );

  ngOnInit() {
    // Connecting an account ends in a full-page redirect to `?sso=<result>`.
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        startWith(null),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.showSsoResult());
  }

  connectedAccounts() {
    this.menuOpen.set(false);
    this.accountsOpen.set(true);
  }

  private showSsoResult() {
    const result = this.router
      .parseUrl(this.router.url)
      .queryParamMap.get("sso");
    if (!result) {
      return;
    }

    if (result === SSO_LINKED) {
      this.me.reload();
      this.accountsOpen.set(true);
    } else {
      this.ssoError.set(
        new AppError(
          ssoErrorMessage(result, this.config.ui?.oidcLabel || "SSO"),
        ),
      );
    }
    this.router.navigate([], {
      queryParams: { sso: null },
      queryParamsHandling: "merge",
      replaceUrl: true,
    });
  }

  changePassword() {
    this.menuOpen.set(false);
    this.passwordOpen.set(true);
  }

  changeName() {
    this.menuOpen.set(false);
    this.nameOpen.set(true);
  }

  nameChanged() {
    this.me.reload();
    this.nameOpen.set(false);
  }

  passwordChanged() {
    this.me.reload();
    this.passwordOpen.set(false);
  }

  logout() {
    this.menuOpen.set(false);
    this.config.authorization = null;
    this.router.navigate(["/login"]);
  }
}
