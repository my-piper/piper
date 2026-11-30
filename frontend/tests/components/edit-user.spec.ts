import { provideHttpClient, withXhr } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import {
  fakeAsync,
  flushMicrotasks,
  TestBed,
  tick,
} from "@angular/core/testing";
import { ActivatedRoute, Router } from "@angular/router";
import { of } from "rxjs";
import { vi } from "vitest";
import { EditUserComponent } from "src/app/users/edit/edit-user.component";
import { UI_DELAY } from "src/consts/ui";
import { Languages } from "src/enums/languages";
import { User } from "src/models/user";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { toInstance } from "src/utils/models";
import { userPlain } from "../fixtures/plain";
import { expectConsoleError } from "../helpers/console";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { finish } from "../helpers/editor";

/**
 * Wire contract (backend/api/users/add-user.ts, update-user.ts):
 * POST /api/users adds a user and PATCH /api/users/:_id saves one; both
 * check the body against the whole user schema (`_id` and `email` required)
 * and answer with the stored user. A refusal answers 400 with a message.
 */
function setup(user?: User, features: "password_auth"[] = []) {
  seedAuthorization(userPlain("admin"));
  TestBed.configureTestingModule({
    imports: [EditUserComponent],
    providers: [
      provideTestConfig({ ui: { features } }),
      provideHttpClient(withXhr()),
      provideHttpClientTesting(),
      { provide: CURRENT_LANGUAGE, useValue: Languages.en },
      { provide: ActivatedRoute, useValue: { data: of({ user }) } },
    ],
  });
  const controller = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(EditUserComponent);
  const element: HTMLElement = fixture.nativeElement;
  const added: User[] = [];
  const saved: User[] = [];
  fixture.componentInstance.added.subscribe((u) => added.push(u));
  fixture.componentInstance.saved.subscribe((u) => saved.push(u));
  fixture.detectChanges();
  flushMicrotasks();

  const field = <T extends HTMLElement = HTMLInputElement>(id: string) =>
    element.querySelector<T>(`[data-testid=${id}]`);

  return {
    fixture,
    controller,
    element,
    added,
    saved,
    field,
    type: (id: string, value: string) => {
      const input = field(id)!;
      input.value = value;
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("blur"));
      fixture.detectChanges();
    },
    check: (id: string) => {
      field(id)!.click();
      fixture.detectChanges();
    },
    save: () => {
      field<HTMLButtonElement>("save-user")!.click();
      fixture.detectChanges();
    },
  };
}

describe("EditUserComponent", () => {
  it("adds a user from the typed fields", fakeAsync(() => {
    const page = setup();
    page.type("user-login", "new_user");
    page.type("user-email", "new@piper.test");
    page.check("role-engineer");

    page.save();
    const request = page.controller.expectOne("/api/users");
    request.flush({
      _id: "new_user",
      email: "new@piper.test",
      roles: ["engineer"],
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    tick(UI_DELAY);

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({
      _id: "new_user",
      email: "new@piper.test",
      roles: ["engineer"],
    });
    expect(page.added.map((u) => u._id)).toEqual(["new_user"]);
    expect(page.saved).toEqual([]);
    page.controller.verify();
    finish();
  }));

  it("saves an existing user with its login locked", fakeAsync(() => {
    const page = setup(toInstance(userPlain("engineer"), User));
    page.type("user-email", "renamed@piper.test");
    page.check("role-admin");

    page.save();
    const request = page.controller.expectOne("/api/users/user_engineer");
    request.flush({ ...userPlain("engineer"), email: "renamed@piper.test" });
    tick(UI_DELAY);

    expect(page.field("user-login")!.disabled).toBe(true);
    expect(page.field("user-login")!.value).toBe("user_engineer");
    expect(page.field("role-engineer")!.checked).toBe(true);
    expect(request.request.method).toBe("PATCH");
    expect(request.request.body).toEqual({
      _id: "user_engineer",
      email: "renamed@piper.test",
      roles: ["admin", "engineer"],
    });
    expect(page.saved.map((u) => u.email)).toEqual(["renamed@piper.test"]);
    page.controller.verify();
    finish();
  }));

  it("keeps the current password when it is left empty", fakeAsync(() => {
    const page = setup(toInstance(userPlain("owner"), User), ["password_auth"]);

    page.save();
    const request = page.controller.expectOne("/api/users/user_owner");
    request.flush(userPlain("owner"));
    tick(UI_DELAY);

    expect(request.request.body).not.toHaveProperty("password");
    page.controller.verify();
    finish();
  }));

  it("sends a generated password for a new user", fakeAsync(() => {
    const page = setup(undefined, ["password_auth"]);
    page.type("user-login", "new_user");
    page.type("user-email", "new@piper.test");
    page.field<HTMLButtonElement>("generate-password")!.click();
    page.fixture.detectChanges();

    page.save();
    const request = page.controller.expectOne("/api/users");
    request.flush({ _id: "new_user", email: "new@piper.test", roles: [] });
    tick(UI_DELAY);

    const generated = page.field("user-password")!.value;
    expect(generated).toMatch(/^.{6,18}$/);
    expect(request.request.body).toEqual({
      _id: "new_user",
      email: "new@piper.test",
      password: generated,
      roles: [],
    });
    page.controller.verify();
    finish();
  }));

  it("requires a password for a new user while password login is on", fakeAsync(() => {
    const page = setup(undefined, ["password_auth"]);
    page.type("user-login", "new_user");
    page.type("user-email", "new@piper.test");

    page.save();

    expect(page.field("user-password-error")!.textContent!.trim()).toBe(
      "Set a password for the new user",
    );
    page.controller.verify();
    finish();
  }));

  it("shows the field errors and does not save an invalid user", fakeAsync(() => {
    const page = setup();
    page.type("user-login", "No");
    page.type("user-email", "not-an-email");

    page.save();

    expect(page.field("user-login-error")!.textContent!.trim()).toBe(
      "Use 3 to 15 characters: lowercase letters, digits, - _ .",
    );
    expect(page.field("user-email-error")!.textContent!.trim()).toBe(
      "Enter an email address like name@example.com",
    );
    page.controller.verify();
    finish();
  }));

  for (const { features, password } of [
    { features: ["password_auth" as const], password: true },
    { features: [], password: false },
  ]) {
    it(`${password ? "shows" : "hides"} the password with ${features.join(", ") || "password login off"}`, fakeAsync(() => {
      const page = setup(undefined, features);

      expect(!!page.field("user-password")).toBe(password);
      expect(!!page.field("generate-password")).toBe(password);
      page.controller.verify();
      finish();
    }));
  }

  it("shows a refused save above the form", fakeAsync(() => {
    expectConsoleError("Process HTTP error 400");
    const page = setup(toInstance(userPlain("owner"), User));

    page.save();
    page.controller
      .expectOne("/api/users/user_owner")
      .flush("User schema invalid", { status: 400, statusText: "Bad Request" });
    tick(UI_DELAY);
    page.fixture.detectChanges();

    expect(page.field("user-error")!.textContent).toContain(
      "User schema invalid",
    );
    expect(page.saved).toEqual([]);
    page.controller.verify();
    finish();
  }));

  it("returns to the users on Cancel without saving", fakeAsync(() => {
    const page = setup();
    const navigate = vi
      .spyOn(TestBed.inject(Router), "navigate")
      .mockResolvedValue(true);

    page.element
      .querySelector<HTMLButtonElement>("footer button[type=button]")!
      .click();

    expect(navigate).toHaveBeenCalledWith([".."], expect.anything());
    expect(page.added).toEqual([]);
    page.controller.verify();
    finish();
  }));
});
