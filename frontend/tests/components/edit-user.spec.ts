import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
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
import { bindRouteData } from "../helpers/component";
import { TIMERS_WITHOUT_FRAMES } from "../helpers/timers";

/**
 * Wire contract (backend/api/users/add-user.ts, update-user.ts):
 * POST /api/users adds a user and PATCH /api/users/:_id saves one; both
 * answer with the stored user. A new user is sent without `_id` (the backend
 * gives it an opaque one); a saved user is sent with its own `_id`. A refusal
 * answers 400 with a message.
 */
async function setup(user?: User, features: "password_auth"[] = []) {
  seedAuthorization(userPlain("admin"));
  TestBed.configureTestingModule({
    imports: [EditUserComponent],
    providers: [
      provideTestConfig({ ui: { features } }),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: CURRENT_LANGUAGE, useValue: Languages.en },
      { provide: ActivatedRoute, useValue: { data: of({ user }) } },
    ],
  });
  const controller = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(EditUserComponent);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  const element: HTMLElement = fixture.nativeElement;
  const added: User[] = [];
  const saved: User[] = [];
  fixture.componentInstance.added.subscribe((u) => added.push(u));
  fixture.componentInstance.saved.subscribe((u) => saved.push(u));
  fixture.detectChanges();
  await vi.advanceTimersByTimeAsync(0);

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
  it("adds a user from the typed fields without an ID", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup();
    page.type("user-name", "  New User ");
    page.type("user-email", "new@piper.test");
    page.check("role-editor");

    page.save();
    const request = page.controller.expectOne("/api/users");
    request.flush({
      _id: "u8f3k2",
      name: "New User",
      email: "new@piper.test",
      roles: ["editor"],
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({
      name: "New User",
      email: "new@piper.test",
      roles: ["editor"],
    });
    expect(page.added.map((u) => u._id)).toEqual(["u8f3k2"]);
    expect(page.saved).toEqual([]);
    page.controller.verify();
  });

  it("leaves the name out of a new user when none is typed", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup();
    page.type("user-email", "new@piper.test");

    page.save();
    const request = page.controller.expectOne("/api/users");
    request.flush({ _id: "u8f3k2", email: "new@piper.test", roles: [] });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.body).toEqual({
      email: "new@piper.test",
      roles: [],
    });
    page.controller.verify();
  });

  it("has no login field and focuses the name of a new user", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup();

    // Taiga focuses a text field at the latest after a second
    await vi.advanceTimersByTimeAsync(1000);

    expect(page.element.querySelector("#user-login")).toBeNull();
    expect(page.field("user-login")).toBeNull();
    expect(document.activeElement).toBe(page.field("user-name"));
    page.controller.verify();
  });

  it("focuses the email of an existing user", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup(toInstance(userPlain("editor"), User));

    await vi.advanceTimersByTimeAsync(1000);

    expect(document.activeElement).toBe(page.field("user-email"));
    page.controller.verify();
  });

  it("saves an existing user under its own ID", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup(
      toInstance({ ...userPlain("editor"), name: "Editor" }, User),
    );
    page.type("user-email", "renamed@piper.test");
    page.check("role-admin");

    page.save();
    const request = page.controller.expectOne("/api/users/user_editor");
    request.flush({ ...userPlain("editor"), email: "renamed@piper.test" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(page.field("user-login")).toBeNull();
    expect(page.field("user-name")!.value).toBe("Editor");
    expect(page.field("role-editor")!.checked).toBe(true);
    expect(request.request.method).toBe("PATCH");
    expect(request.request.body).toEqual({
      _id: "user_editor",
      name: "Editor",
      email: "renamed@piper.test",
      roles: ["admin", "editor"],
    });
    expect(page.saved.map((u) => u.email)).toEqual(["renamed@piper.test"]);
    page.controller.verify();
  });

  it("keeps the current password when it is left empty", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup(toInstance(userPlain("owner"), User), [
      "password_auth",
    ]);

    page.save();
    const request = page.controller.expectOne("/api/users/user_owner");
    request.flush(userPlain("owner"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.body).not.toHaveProperty("password");
    page.controller.verify();
  });

  it("sends a generated password for a new user", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup(undefined, ["password_auth"]);
    page.type("user-email", "new@piper.test");
    page.field<HTMLButtonElement>("generate-password")!.click();
    page.fixture.detectChanges();

    page.save();
    const request = page.controller.expectOne("/api/users");
    request.flush({ _id: "u8f3k2", email: "new@piper.test", roles: [] });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    const generated = page.field("user-password")!.value;
    expect(generated).toMatch(/^.{6,18}$/);
    expect(request.request.body).toEqual({
      email: "new@piper.test",
      password: generated,
      roles: [],
    });
    page.controller.verify();
  });

  it("requires a password for a new user while password login is on", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup(undefined, ["password_auth"]);
    page.type("user-email", "new@piper.test");

    page.save();

    expect(page.field("user-password-error")!.textContent!.trim()).toBe(
      "Set a password for the new user",
    );
    page.controller.verify();
  });

  it("shows the field errors and does not save an invalid user", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup();
    page.type("user-name", "x".repeat(65));
    page.type("user-email", "not-an-email");

    page.save();

    expect(page.field("user-name-error")!.textContent!.trim()).toBe(
      "Use up to 64 characters, without control characters.",
    );
    expect(page.field("user-email-error")!.textContent!.trim()).toBe(
      "Enter an email address like name@example.com",
    );
    page.controller.verify();
  });

  for (const { features, password } of [
    { features: ["password_auth" as const], password: true },
    { features: [], password: false },
  ]) {
    it(`${password ? "shows" : "hides"} the password with ${features.join(", ") || "password login off"}`, async () => {
      vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
      const page = await setup(undefined, features);

      expect(!!page.field("user-password")).toBe(password);
      expect(!!page.field("generate-password")).toBe(password);
      page.controller.verify();
    });
  }

  it("shows a refused save above the form", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    expectConsoleError("Process HTTP error 400");
    const page = await setup(toInstance(userPlain("owner"), User));

    page.save();
    page.controller
      .expectOne("/api/users/user_owner")
      .flush("User schema invalid", { status: 400, statusText: "Bad Request" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(page.field("user-error")!.textContent).toContain(
      "User schema invalid",
    );
    expect(page.saved).toEqual([]);
    page.controller.verify();
  });

  it("returns to the users on Cancel without saving", async () => {
    vi.useFakeTimers(TIMERS_WITHOUT_FRAMES);
    const page = await setup();
    const navigate = vi
      .spyOn(TestBed.inject(Router), "navigate")
      .mockResolvedValue(true);

    page.element
      .querySelector<HTMLButtonElement>("footer button[type=button]")!
      .click();

    expect(navigate).toHaveBeenCalledWith([".."], expect.anything());
    expect(page.added).toEqual([]);
    page.controller.verify();
  });
});
