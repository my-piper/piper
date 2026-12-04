import { HttpTestingController } from "@angular/common/http/testing";
import { EventEmitter } from "@angular/core";
import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { Router } from "@angular/router";
import { EditUserComponent } from "src/app/users/edit/edit-user.component";
import { UsersComponent } from "src/app/users/users.component";
import { User } from "src/models/user";
import { toInstance } from "src/utils/models";
import { UI_DELAY } from "src/consts/ui";
import { userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { dialogButton, openDialog, popupRoot } from "../helpers/taiga";
import { configureAppTestingModule, finish } from "../helpers/editor";
import { useZonelessChangeDetection } from "../helpers/zoneless";

/** GET /api/users lists users (backend/api/users). */
function setup(users = [userPlain("owner"), userPlain("engineer")]) {
  seedAuthorization(userPlain("admin"));
  configureAppTestingModule([{ path: "users", children: [] }]);
  const fixture = TestBed.createComponent(UsersComponent);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain("admin")));
  controller
    .expectOne((r) => r.method === "GET" && r.url === "/api/users")
    .flush(users);
  tick(UI_DELAY);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  // the first column shows the user's name (their ID while it is unset)
  const names = () =>
    Array.from(element.querySelectorAll("tbody tr td:nth-child(1)")).map((td) =>
      td.textContent.trim(),
    );
  const headers = () =>
    Array.from(element.querySelectorAll("thead th")).map((th) =>
      th.textContent.trim(),
    );
  return { fixture, controller, element, names, headers };
}

/**
 * Clicks the first row's Delete and renders the confirmation. Returns a
 * function that renders the page and the dialog again.
 */
function clickDelete(page: ReturnType<typeof setup>) {
  // the portal host for the dialog, only where a spec needs it
  const root = popupRoot();
  const render = () => {
    page.fixture.detectChanges();
    root.detectChanges();
    tick();
  };
  page.element
    .querySelector<HTMLButtonElement>("tbody tr button.delete")
    .click();
  render();
  return render;
}

/**
 * The add or edit dialog as the routed dialog hands it over: only its
 * `added` and `saved` outputs matter to the list.
 */
function editDialog() {
  return Object.assign(Object.create(EditUserComponent.prototype), {
    added: new EventEmitter<User>(),
    saved: new EventEmitter<User>(),
  }) as EditUserComponent & {
    added: EventEmitter<User>;
    saved: EventEmitter<User>;
  };
}

describe("UsersComponent", () => {
  useZonelessChangeDetection();

  it("lists users and links Create to the add form", fakeAsync(() => {
    const page = setup();

    const create = Array.from(
      page.element.querySelectorAll<HTMLAnchorElement>(
        ".app-container header a",
      ),
    ).find((a) => a.textContent.includes("Create"));

    expect(page.names()).toEqual(["user_owner", "user_engineer"]);
    expect(create.getAttribute("href")).toMatch(/\/add$/);
    page.controller.verify();
    finish();
  }));

  it("links each user by name, falling back to the ID, without a login column", fakeAsync(() => {
    const page = setup([
      { ...userPlain("owner"), name: "Olivia Owner" },
      userPlain("engineer"),
    ]);

    const links = Array.from(
      page.element.querySelectorAll<HTMLAnchorElement>(
        "tbody tr td:first-child a",
      ),
    );

    expect(page.headers()).not.toContain("Login");
    expect(page.headers()[0]).toBe("Name");
    expect(links.map((a) => a.textContent.trim())).toEqual([
      "Olivia Owner",
      "user_engineer",
    ]);
    expect(links[0].getAttribute("href")).toMatch(/\/user_owner$/);
    expect(links[1].getAttribute("href")).toMatch(/\/user_engineer$/);
    page.controller.verify();
    finish();
  }));

  it("shows each user's roles in a Roles column, admins without an icon", fakeAsync(() => {
    const page = setup([
      { ...userPlain("admin"), roles: ["engineer", "admin"] },
      userPlain("engineer"),
      { ...userPlain("owner"), provider: "google" },
    ]);

    const roles = Array.from(
      page.element.querySelectorAll("tbody tr td:nth-child(3)"),
    ).map((td) =>
      Array.from(td.querySelectorAll("[tuiChip]")).map((chip) =>
        chip.textContent.trim(),
      ),
    );

    expect(page.headers().slice(0, 4)).toEqual([
      "Name",
      "Email",
      "Roles",
      "Created at",
    ]);
    expect(roles).toEqual([["Admin", "Engineer"], ["Engineer"], []]);
    expect(page.element.querySelector("tbody tui-icon")).toBeNull();
    page.controller.verify();
    finish();
  }));

  it("deletes a user after the confirmation", fakeAsync(() => {
    const page = setup();

    clickDelete(page);
    page.controller.expectNone("/api/users/user_owner");
    const question = openDialog().textContent;
    dialogButton("Delete").click();
    const request = page.controller.expectOne("/api/users/user_owner");
    request.flush(null);
    tick(UI_DELAY);
    page.fixture.detectChanges();

    expect(question).toContain("Delete user?");
    expect(question).toContain("«owner@piper.test» will be deleted");
    expect(request.request.method).toBe("DELETE");
    expect(page.names()).toEqual(["user_engineer"]);
    page.controller.verify();
    finish();
  }));

  it("keeps the user when the deletion is cancelled", fakeAsync(() => {
    const page = setup();

    const render = clickDelete(page);
    dialogButton("Cancel").click();
    render();

    page.controller.expectNone("/api/users/user_owner");
    expect(page.names()).toEqual(["user_owner", "user_engineer"]);
    page.controller.verify();
    finish();
  }));

  it("puts an added user on top and closes the dialog", fakeAsync(() => {
    const page = setup();
    const navigate = vi
      .spyOn(TestBed.inject(Router), "navigate")
      .mockResolvedValue(true);
    const dialog = editDialog();
    page.fixture.componentInstance.activate(dialog);

    dialog.added.emit(toInstance({ ...userPlain("admin") }, User));
    page.fixture.detectChanges();

    expect(page.names()).toEqual(["user_admin", "user_owner", "user_engineer"]);
    expect(navigate).toHaveBeenCalledWith(["./"], expect.anything());
    page.controller.verify();
    finish();
  }));

  it("shows a saved user's new name in its row", fakeAsync(() => {
    const page = setup();
    vi.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
    const dialog = editDialog();
    page.fixture.componentInstance.activate(dialog);

    dialog.saved.emit(
      toInstance({ ...userPlain("engineer"), name: "Erin Engineer" }, User),
    );
    page.fixture.detectChanges();

    expect(page.names()).toEqual(["user_owner", "Erin Engineer"]);
    page.controller.verify();
    finish();
  }));
});
