import { provideHttpClient, withXhr } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { provideTaiga } from "@taiga-ui/core";
import { AuthSettingsComponent } from "src/app/settings/auth/auth-settings.component";
import { UI_DELAY } from "src/consts/ui";
import { AppConfig } from "src/models/app-config";
import { authSettingsPlain, Plain, userPlain } from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { finish } from "../helpers/editor";
import {
  dialogButton,
  isLoading,
  openDialog,
  popupRoot,
} from "../helpers/taiga";

const SETTINGS_URL = "/api/settings/auth";

/**
 * GET /api/settings/auth shows the Authentication section, PUT saves it and
 * answers the same shape, POST .../test-connection runs discovery
 * (backend/api/settings/auth.ts, docs/backend-http-contracts.md, Settings).
 */
function setup(settings: Plain = authSettingsPlain()) {
  seedAuthorization(userPlain("admin"));
  TestBed.configureTestingModule({
    imports: [AuthSettingsComponent],
    providers: [
      provideTaiga(),
      provideTestConfig({
        ui: {
          features: ["password_auth", "oidc_auth"],
          oidcLabel: "Authentik",
        },
      }),
      provideHttpClient(withXhr()),
      provideHttpClientTesting(),
    ],
  });
  const controller = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(AuthSettingsComponent);
  const root = popupRoot();
  // The popup root replaced the page in the document; switches and submit
  // buttons act only on connected elements.
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  controller
    .expectOne((r) => r.method === "GET" && r.url === SETTINGS_URL)
    .flush(settings);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  const render = () => {
    fixture.detectChanges();
    root.detectChanges();
    tick();
  };
  const input = (selector: string) =>
    element.querySelector<HTMLInputElement>(selector);
  const type = (selector: string, value: string) => {
    const field = input(selector);
    field.value = value;
    field.dispatchEvent(new Event("input"));
    render();
  };
  const click = (selector: string) => {
    element.querySelector<HTMLElement>(selector).click();
    render();
  };
  const save = () => {
    element.querySelector<HTMLButtonElement>("button[type=submit]").click();
    render();
  };
  const expectSave = () =>
    controller.expectOne((r) => r.method === "PUT" && r.url === SETTINGS_URL);
  return {
    fixture,
    controller,
    element,
    render,
    input,
    type,
    click,
    save,
    expectSave,
  };
}

/** What the page sends for the fixture's settings left as they are. */
function unchangedRequest(): Plain {
  return {
    password: true,
    signup: false,
    ssoCreateAccounts: true,
    sso: {
      enabled: true,
      issuer: "https://auth.piper.test/application/o/piper/",
      clientId: "piper",
      label: "Authentik",
    },
  };
}

describe("AuthSettingsComponent", () => {
  it("shows the stored settings with the secret only as set", fakeAsync(() => {
    const page = setup();

    expect(page.input("input.password").checked).toBe(true);
    expect(page.input("input.signup").checked).toBe(false);
    expect(page.input("input.sso").checked).toBe(true);
    expect(page.input("input.sso-create-accounts").checked).toBe(true);
    expect(page.input("#sso-issuer").value).toBe(
      "https://auth.piper.test/application/o/piper/",
    );
    expect(page.input("#sso-client-id").value).toBe("piper");
    expect(page.input("#sso-label").value).toBe("Authentik");
    expect(page.input("#sso-client-secret")).toBeNull();
    expect(
      page.element.querySelector("[data-cy=secret-state]").textContent.trim(),
    ).toBe("Set");
    expect(page.input("#sso-redirect-uri").value).toBe(
      "http://piper.test/oauth/oidc/callback",
    );
    expect(page.input("#sso-redirect-uri").readOnly).toBe(true);
    expect(
      page.element.querySelector("[data-cy=auth-changed]").textContent,
    ).toMatch(/Last changed by user_admin,\s+Nov 1, 2026/);
    page.controller.verify();
    finish();
  }));

  it("names the command line and the env seed as who changed it", fakeAsync(() => {
    const page = setup({ ...authSettingsPlain(), updatedBy: "cli" });

    expect(
      page.element.querySelector("[data-cy=auth-changed]").textContent,
    ).toContain("Last changed by the command line");
    page.controller.verify();
    finish();
  }));

  it("says the defaults apply while nothing was saved", fakeAsync(() => {
    const settings = authSettingsPlain();
    delete settings["updatedAt"];
    delete settings["updatedBy"];

    const page = setup(settings);

    expect(
      page.element.querySelector("[data-cy=auth-changed]").textContent.trim(),
    ).toBe("Default settings, not changed yet");
    page.controller.verify();
    finish();
  }));

  it("disables self-signup while password login is off", fakeAsync(() => {
    const page = setup();

    page.click("input.password");
    const offDisabled = page.input("input.signup").disabled;
    page.click("input.password");

    expect(offDisabled).toBe(true);
    expect(page.input("input.signup").disabled).toBe(false);
    page.controller.verify();
    finish();
  }));

  it("saves without a secret, which keeps the stored one", fakeAsync(() => {
    const page = setup();
    page.click("input.signup");

    page.save();
    const request = page.expectSave();
    const busy = isLoading(page.element.querySelector("button[type=submit]"));
    request.flush({
      ...authSettingsPlain(),
      signup: true,
      updatedAt: "2026-11-30T09:00:00.000Z",
    });
    tick(UI_DELAY);
    page.render();

    expect(openDialog()).toBeNull();
    expect(request.request.body).toEqual({
      ...unchangedRequest(),
      signup: true,
    });
    expect(busy).toBe(true);
    expect(page.input("input.signup").checked).toBe(true);
    expect(
      page.element.querySelector("[data-cy=auth-changed]").textContent,
    ).toContain("Nov 30, 2026");
    page.controller.verify();
    finish();
  }));

  it("sends a replaced secret once and forgets it after saving", fakeAsync(() => {
    const page = setup();

    page.click("button.replace-secret");
    page.type("#sso-client-secret", "new-secret");
    page.save();
    const request = page.expectSave();
    request.flush(authSettingsPlain());
    tick(UI_DELAY);
    page.render();

    expect(request.request.body).toEqual({
      ...unchangedRequest(),
      sso: {
        ...(unchangedRequest()["sso"] as Plain),
        clientSecret: "new-secret",
      },
    });
    expect(page.input("#sso-client-secret")).toBeNull();
    expect(
      page.element.querySelector("[data-cy=secret-state]").textContent.trim(),
    ).toBe("Set");
    page.controller.verify();
    finish();
  }));

  it("keeps the stored secret when replacing is cancelled", fakeAsync(() => {
    const page = setup();
    page.click("button.replace-secret");
    page.type("#sso-client-secret", "typo");

    page.click("button.keep-secret");
    page.save();
    const request = page.expectSave();
    request.flush(authSettingsPlain());
    tick(UI_DELAY);

    expect(request.request.body).toEqual(unchangedRequest());
    page.controller.verify();
    finish();
  }));

  it("asks for a secret when none is stored", fakeAsync(() => {
    const settings = authSettingsPlain();
    settings["sso"] = {
      ...(settings["sso"] as Plain),
      enabled: false,
      clientSecretSet: false,
    };

    const page = setup(settings);

    expect(page.input("#sso-client-secret").type).toBe("password");
    expect(
      page.element.querySelector("[data-cy=secret-state]").textContent.trim(),
    ).toBe("Not set");
    expect(page.element.querySelector("button.replace-secret")).toBeNull();
    page.controller.verify();
    finish();
  }));

  it("warns how many users turning SSO off locks out, and saves on confirm", fakeAsync(() => {
    const page = setup();
    page.click("input.sso");

    page.save();
    const question = openDialog().textContent;
    page.controller.expectNone(SETTINGS_URL);
    dialogButton("Save").click();
    page.render();
    const request = page.expectSave();
    request.flush(authSettingsPlain());
    tick(UI_DELAY);

    expect(question).toContain(
      "2 users sign in only with Authentik and will no longer be able to sign in.",
    );
    expect((request.request.body as Plain)["sso"]).toEqual({
      ...(unchangedRequest()["sso"] as Plain),
      enabled: false,
    });
    page.controller.verify();
    finish();
  }));

  it("doesn't save when the warning is cancelled", fakeAsync(() => {
    const page = setup();
    page.click("input.password");

    page.save();
    const question = openDialog().textContent;
    dialogButton("Cancel").click();
    page.render();

    expect(question).toContain(
      "3 users sign in only with a password and will no longer be able to sign in.",
    );
    page.controller.expectNone(SETTINGS_URL);
    page.controller.verify();
    finish();
  }));

  it("warns that a new issuer disconnects every linked user", fakeAsync(() => {
    const page = setup();
    page.type("#sso-issuer", "https://login.piper.test/");

    page.save();
    const question = openDialog().textContent;
    dialogButton("Cancel").click();
    page.render();

    expect(question).toContain(
      "5 users connected to the current issuer must connect their Authentik account again.",
    );
    expect(question).toContain(
      "2 users of them have no password and can no longer sign in on their own.",
    );
    page.controller.verify();
    finish();
  }));

  it("escapes the admin's label in the warning", fakeAsync(() => {
    const settings = authSettingsPlain();
    settings["sso"] = {
      ...(settings["sso"] as Plain),
      label: "<b>Corp</b>",
    };
    const page = setup(settings);
    page.click("input.sso");

    page.save();
    const dialog = openDialog();
    const bold = dialog.querySelector("b");
    const text = dialog.textContent;
    dialogButton("Cancel").click();
    page.render();

    expect(bold).toBeNull();
    expect(text).toContain("sign in only with <b>Corp</b>");
    page.controller.verify();
    finish();
  }));

  it("saves without a warning when nobody is locked out", fakeAsync(() => {
    const settings = authSettingsPlain();
    settings["lockout"] = {
      ssoOnly: 0,
      passwordOnly: 0,
      ssoLinked: 0,
      ssoStale: 0,
    };
    const page = setup(settings);
    page.click("input.sso");

    page.save();
    page.expectSave().flush(authSettingsPlain());
    tick(UI_DELAY);

    expect(openDialog()).toBeNull();
    page.controller.verify();
    finish();
  }));

  for (const { code, message } of [
    {
      code: "no_sign_in_method",
      message: "Keep password sign-in or single sign-on turned on",
    },
    {
      code: "admin_without_sso",
      message:
        "Connect single sign-on to your account before turning password sign-in off",
    },
    {
      code: "sso_incomplete",
      message:
        "Single sign-on needs an issuer, a client ID and a client secret",
    },
    {
      code: "sso_discovery_failed",
      message: "OIDC discovery failed: unexpected HTTP response status code",
    },
  ]) {
    it(`shows the refusal ${code} next to the form`, fakeAsync(() => {
      expectConsoleError("Process HTTP error 400");
      const page = setup();
      page.click("input.signup");

      page.save();
      page
        .expectSave()
        .flush(
          { message, details: { code } },
          { status: 400, statusText: "Bad Request" },
        );
      tick(UI_DELAY);
      page.render();

      expect(
        page.element.querySelector("[data-cy=auth-refusal]").textContent.trim(),
      ).toBe(message);
      expect(openDialog()).toBeNull();
      expect(page.input("input.signup").checked).toBe(true);
      page.controller.verify();
      finish();
    }));
  }

  it("shows other failures in the error dialog", fakeAsync(() => {
    expectConsoleError("Process HTTP error 400");
    const page = setup();

    page.save();
    page
      .expectSave()
      .flush("You aren't admin", { status: 400, statusText: "Bad Request" });
    tick(UI_DELAY);
    page.render();

    expect(openDialog().textContent).toContain("You aren't admin");
    expect(page.element.querySelector("[data-cy=auth-refusal]")).toBeNull();
    page.controller.verify();
    finish();
  }));

  it("tests the connection with the typed client and the stored secret", fakeAsync(() => {
    const page = setup();
    page.type("#sso-client-id", "piper-2");

    page.click("button.test-connection");
    const request = page.controller.expectOne(
      `${SETTINGS_URL}/test-connection`,
    );
    request.flush({ ok: true, issuer: "https://auth.piper.test/o/piper/" });
    tick(UI_DELAY);
    page.render();

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({
      issuer: "https://auth.piper.test/application/o/piper/",
      clientId: "piper-2",
    });
    expect(
      page.element.querySelector("[data-cy=connection-result]").textContent,
    ).toContain("Connected to https://auth.piper.test/o/piper/");
    page.controller.verify();
    finish();
  }));

  it("says why the connection failed, with a typed secret", fakeAsync(() => {
    const page = setup();
    page.click("button.replace-secret");
    page.type("#sso-client-secret", "new-secret");

    page.click("button.test-connection");
    const request = page.controller.expectOne(
      `${SETTINGS_URL}/test-connection`,
    );
    request.flush({ ok: false, error: "getaddrinfo ENOTFOUND" });
    tick(UI_DELAY);
    page.render();

    expect((request.request.body as Plain)["clientSecret"]).toBe("new-secret");
    expect(
      page.element.querySelector("[data-cy=connection-result]").textContent,
    ).toContain("Connection failed: getaddrinfo ENOTFOUND");
    page.controller.verify();
    finish();
  }));

  it("applies the saved methods to this page's sign-in features", fakeAsync(() => {
    const page = setup();
    const config = TestBed.inject(AppConfig);

    page.save();
    page.expectSave().flush({
      ...authSettingsPlain(),
      password: false,
      signup: true,
      sso: { ...(authSettingsPlain()["sso"] as Plain), label: "Corp" },
    });
    tick(UI_DELAY);

    expect(config.ui.features).toEqual(["oidc_auth"]);
    expect(config.ui.oidcLabel).toBe("Corp");
    page.controller.verify();
    finish();
  }));
});
