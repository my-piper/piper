import { CommonModule } from "@angular/common";
import { provideHttpClient, withXhr } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { Component, ChangeDetectionStrategy } from "@angular/core";
import { TestBed, fakeAsync, tick } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { ReactiveFormsModule } from "@angular/forms";
import {
  provideTaiga,
  TuiButton,
  TuiDataList,
  TuiDialog,
  TuiDropdown,
  TuiIcon,
} from "@taiga-ui/core";
import { provideRouter, Router } from "@angular/router";
import { ConnectedAccountsComponent } from "src/app/connected-accounts/connected-accounts.component";
import { User } from "src/models/user";
import { MeManager } from "src/services/me.service";
import { toInstance } from "src/utils/models";
import { UI_DELAY } from "src/consts/ui";
import { userPlain } from "../fixtures/plain";
import { PlainAppConfig } from "../fixtures/runtime-config";
import { createWithPopupRoot, openDialog } from "../helpers/taiga";
import { ChangeNameComponent } from "src/app/change-name/change-name.component";
import { ChangePasswordComponent } from "src/app/change-password/change-password.component";
import { UserNamePipe } from "src/pipes/user-name";
import { MeUserComponent } from "src/app/me-user/me-user.component";
import { Languages } from "src/enums/languages";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { provideValidationErrors } from "src/providers/validation-errors";
import { TaigaFormsModule } from "src/app/taiga-forms.module";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { provideTestConfig } from "../helpers/config";
import { provideSocketDouble } from "../helpers/socket";
import { useZonelessChangeDetection } from "../helpers/zoneless";

@Component({
  selector: "app-me-user-host",
  template: `<app-me-user></app-me-user>`,
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
class MeUserHost {}

async function render(
  config: Partial<PlainAppConfig> = {},
  url: string | null = null,
) {
  await TestBed.configureTestingModule({
    declarations: [
      MeUserHost,
      MeUserComponent,
      ChangeNameComponent,
      ChangePasswordComponent,
      I18nPipe,
    ],
    imports: [
      UserNamePipe,
      ErrorDialogComponent,
      ConnectedAccountsComponent,
      TuiDialog,
      CommonModule,
      ReactiveFormsModule,
      TaigaFormsModule,
      TuiButton,
      TuiIcon,
      ...TuiDataList,
      ...TuiDropdown,
    ],
    providers: [
      provideTaiga(),
      provideTestConfig(config),
      provideValidationErrors(),
      provideSocketDouble(),
      provideHttpClient(withXhr()),
      provideHttpClientTesting(),
      provideRouter([]),
      { provide: CURRENT_LANGUAGE, useValue: Languages.en },
    ],
  }).compileComponents();
  const router = TestBed.inject(Router);
  const navigate = vi.spyOn(router, "navigate").mockResolvedValue(true);
  if (url) {
    vi.spyOn(router, "url", "get").mockReturnValue(url);
  }
  // An `?sso=` result opens a dialog on the first render.
  const { fixture, root } = createWithPopupRoot(MeUserHost);
  fixture.detectChanges();
  const meUser = fixture.debugElement.query(By.directive(MeUserComponent))
    .componentInstance as MeUserComponent;
  return { fixture, meUser, root, navigate };
}

/** The open dialog's title (Taiga renders `label` as its heading). */
function dialogTitle() {
  return openDialog()?.querySelector("header")?.textContent.trim();
}

describe("MeUserComponent modals", () => {
  useZonelessChangeDetection();

  it("opens change password and closes once it is changed", async () => {
    const { fixture, root, meUser } = await render();

    meUser.changePassword();
    fixture.detectChanges();
    root.detectChanges();
    const opened = root.debugElement.query(
      By.directive(ChangePasswordComponent),
    );
    const title = dialogTitle();
    (opened.componentInstance as ChangePasswordComponent).changed.emit();
    fixture.detectChanges();

    expect(title).toBe("Change password");
    expect(meUser.passwordOpen()).toBe(false);
  });

  for (const { features, options } of [
    {
      features: ["password_auth", "oidc_auth"] as const,
      options: [
        "Change name",
        "Change password",
        "Connected accounts",
        "Logout",
      ],
    },
    {
      features: ["oidc_auth"] as const,
      options: ["Change name", "Connected accounts", "Logout"],
    },
  ]) {
    it(`lists ${options.join(", ")} with ${features.join(", ")}`, async () => {
      const { fixture, root, meUser } = await render({
        ui: { features: [...features], oidcLabel: "Authentik" },
      });

      meUser.menuOpen.set(true);
      fixture.detectChanges();
      root.detectChanges();

      const shown = Array.from(
        document.querySelectorAll("tui-data-list button"),
      ).map((b) => b.textContent.trim());
      expect(shown).toEqual(options);
      meUser.menuOpen.set(false);
      fixture.detectChanges();
    });
  }

  it("opens change name with the current name and saves it trimmed", fakeAsync(async () => {
    const { fixture, root, meUser } = await render();
    TestBed.inject(MeManager).user$.next(
      toInstance({ ...userPlain(), name: "Old Name" }, User),
    );
    const reload = vi.spyOn(TestBed.inject(MeManager), "reload");
    const http = TestBed.inject(HttpTestingController);

    meUser.changeName();
    fixture.detectChanges();
    root.detectChanges();
    const title = dialogTitle();
    const changeName = root.debugElement.query(
      By.directive(ChangeNameComponent),
    ).componentInstance as ChangeNameComponent;
    const prefilled = changeName.form.controls.name.value;
    changeName.form.setValue({ name: "  New Name  " });
    changeName.save();
    const request = http.expectOne((r) => r.url.endsWith("/me"));
    request.flush({ _id: "owner", name: "New Name" });
    tick(UI_DELAY);
    fixture.detectChanges();

    expect(title).toBe("Change name");
    expect(prefilled).toBe("Old Name");
    expect(request.request.method).toBe("PATCH");
    expect(request.request.body).toEqual({ name: "New Name" });
    expect(meUser.nameOpen()).toBe(false);
    expect(reload).toHaveBeenCalled();
  }));

  it("does not send a blank or control-character name", async () => {
    const { fixture, root, meUser } = await render();
    const http = TestBed.inject(HttpTestingController);

    meUser.changeName();
    fixture.detectChanges();
    root.detectChanges();
    const changeName = root.debugElement.query(
      By.directive(ChangeNameComponent),
    ).componentInstance as ChangeNameComponent;
    changeName.form.setValue({ name: "   " });
    changeName.save();
    const blank = changeName.form.valid;
    changeName.form.setValue({ name: "bad\u0007name" });
    changeName.save();
    const control = changeName.form.valid;

    expect(blank).toBe(false);
    expect(control).toBe(false);
    http.expectNone((r) => r.url.endsWith("/me"));
  });

  it("offers to set a password to a user without one", async () => {
    const { fixture, root, meUser } = await render();
    TestBed.inject(MeManager).user$.next(
      toInstance({ ...userPlain(), hasPassword: false }, User),
    );

    meUser.changePassword();
    fixture.detectChanges();
    root.detectChanges();

    expect(dialogTitle()).toBe("Set password");
  });

  it("opens connected accounts after an account was connected", async () => {
    const reload = vi.spyOn(MeManager.prototype, "reload");

    const { fixture, root, meUser, navigate } = await render(
      {
        ui: {
          features: ["password_auth", "oidc_auth"],
          oidcLabel: "Authentik",
        },
      },
      "/projects?sso=linked",
    );
    fixture.detectChanges();
    root.detectChanges();

    expect(meUser.accountsOpen()).toBe(true);
    expect(openDialog().textContent).toContain("Connected accounts");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith([], {
      queryParams: { sso: null },
      queryParamsHandling: "merge",
      replaceUrl: true,
    });
  });

  it("explains why connecting an account failed", async () => {
    const { fixture, root, meUser } = await render(
      {
        ui: {
          features: ["password_auth", "oidc_auth"],
          oidcLabel: "Authentik",
        },
      },
      "/projects?sso=sso_linked_elsewhere",
    );
    fixture.detectChanges();
    root.detectChanges();

    expect(meUser.accountsOpen()).toBe(false);
    expect(openDialog().textContent).toContain(
      "This Authentik account is already connected to another user.",
    );
  });
});
