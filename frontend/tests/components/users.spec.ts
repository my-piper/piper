import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { EventEmitter } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { EditUserComponent } from "src/app/users/edit/edit-user.component";
import { PAGE_SIZE, UsersComponent } from "src/app/users/users.component";
import { User } from "src/models/user";
import { toInstance } from "src/utils/models";
import { UI_DELAY } from "src/consts/ui";
import { userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { dialogButton, openDialog, popupRoot } from "../helpers/taiga";
import { configureAppTestingModule } from "../helpers/editor";

/** A full page of users, the last one with `cursor`. */
function fullPage(cursor: string) {
  return Array.from({ length: PAGE_SIZE }, (_, i) => ({
    ...userPlain("editor"),
    _id: `user_${cursor}_${i}`,
    cursor: i === PAGE_SIZE - 1 ? cursor : `${cursor}_${i}`,
  }));
}

/**
 * GET /api/users lists users (backend/api/users): `limit` and `cursor` page
 * them, and a page shorter than `limit` is the last one (ADR 0028).
 */
async function setup(
  users: object[] = [userPlain("owner"), userPlain("editor")],
) {
  seedAuthorization(userPlain("admin"));
  configureAppTestingModule([{ path: "users", children: [] }]);
  const fixture = TestBed.createComponent(UsersComponent);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain("admin")));
  const expectList = () =>
    controller.expectOne((r) => r.method === "GET" && r.url === "/api/users");
  const answer = async (list: TestRequest, page: object[]) => {
    list.flush(page);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  };
  const first = expectList();
  await answer(first, users);
  const element: HTMLElement = fixture.nativeElement;
  const loadMore = () => element.querySelector("[data-testid=load-more]");
  // the first column shows the user's name (their ID while it is unset)
  const names = () =>
    Array.from(element.querySelectorAll("tbody tr td:nth-child(1)")).map((td) =>
      td.textContent.trim(),
    );
  const headers = () =>
    Array.from(element.querySelectorAll("thead th")).map((th) =>
      th.textContent.trim(),
    );
  return {
    fixture,
    controller,
    element,
    names,
    headers,
    first,
    expectList,
    answer,
    loadMore,
  };
}

/**
 * Clicks the first row's Delete and renders the confirmation. Returns a
 * function that renders the page and the dialog again.
 */
async function clickDelete(page: Awaited<ReturnType<typeof setup>>) {
  // the portal host for the dialog, only where a spec needs it
  const root = popupRoot();
  const render = async () => {
    page.fixture.detectChanges();
    root.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
  };
  page.element
    .querySelector<HTMLButtonElement>("tbody tr button.delete")
    .click();
  await render();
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
  it("lists users and links Create to the add form", async () => {
    vi.useFakeTimers();
    const page = await setup();

    const create = Array.from(
      page.element.querySelectorAll<HTMLAnchorElement>(
        ".app-container header a",
      ),
    ).find((a) => a.textContent.includes("Create"));

    expect(page.names()).toEqual(["user_owner", "user_editor"]);
    expect(create.getAttribute("href")).toMatch(/\/add$/);
    page.controller.verify();
  });

  it("links each user by name, falling back to the ID, without a login column", async () => {
    vi.useFakeTimers();
    const page = await setup([
      { ...userPlain("owner"), name: "Olivia Owner" },
      userPlain("editor"),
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
      "user_editor",
    ]);
    expect(links[0].getAttribute("href")).toMatch(/\/user_owner$/);
    expect(links[1].getAttribute("href")).toMatch(/\/user_editor$/);
    page.controller.verify();
  });

  it("shows each user's roles in a Roles column, admins without an icon", async () => {
    vi.useFakeTimers();
    const page = await setup([
      { ...userPlain("admin"), roles: ["editor", "admin"] },
      userPlain("editor"),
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
    expect(roles).toEqual([["Admin", "Editor"], ["Editor"], []]);
    expect(page.element.querySelector("tbody tui-icon")).toBeNull();
    page.controller.verify();
  });

  it("deletes a user after the confirmation", async () => {
    vi.useFakeTimers();
    const page = await setup();

    await clickDelete(page);
    page.controller.expectNone("/api/users/user_owner");
    const question = openDialog().textContent;
    dialogButton("Delete").click();
    const request = page.controller.expectOne("/api/users/user_owner");
    request.flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(question).toContain("Delete user?");
    expect(question).toContain("«owner@piper.test» will be deleted");
    expect(request.request.method).toBe("DELETE");
    expect(page.names()).toEqual(["user_editor"]);
    page.controller.verify();
  });

  it("keeps the user when the deletion is cancelled", async () => {
    vi.useFakeTimers();
    const page = await setup();

    const render = await clickDelete(page);
    dialogButton("Cancel").click();
    await render();

    page.controller.expectNone("/api/users/user_owner");
    expect(page.names()).toEqual(["user_owner", "user_editor"]);
    page.controller.verify();
  });

  it("puts an added user on top and closes the dialog", async () => {
    vi.useFakeTimers();
    const page = await setup();
    const navigate = vi
      .spyOn(TestBed.inject(Router), "navigate")
      .mockResolvedValue(true);
    const dialog = editDialog();
    page.fixture.componentInstance.activate(dialog);

    dialog.added.emit(toInstance({ ...userPlain("admin") }, User));
    page.fixture.detectChanges();

    expect(page.names()).toEqual(["user_admin", "user_owner", "user_editor"]);
    expect(navigate).toHaveBeenCalledWith(["./"], expect.anything());
    page.controller.verify();
  });

  it("shows a saved user's new name in its row", async () => {
    vi.useFakeTimers();
    const page = await setup();
    vi.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
    const dialog = editDialog();
    page.fixture.componentInstance.activate(dialog);

    dialog.saved.emit(
      toInstance({ ...userPlain("editor"), name: "Erin Editor" }, User),
    );
    page.fixture.detectChanges();

    expect(page.names()).toEqual(["user_owner", "Erin Editor"]);
    page.controller.verify();
  });

  it("asks for a page of its size, the next one after the last user's cursor", async () => {
    vi.useFakeTimers();
    const page = await setup(fullPage("cursor_a"));

    page.fixture.componentInstance.pager.loadMore();
    const next = page.expectList();
    await page.answer(next, [{ ...userPlain("owner"), cursor: "cursor_b" }]);

    expect(page.first.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(page.first.request.params.has("cursor")).toBe(false);
    expect(next.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(next.request.params.get("cursor")).toBe("cursor_a");
    expect(page.names().length).toBe(PAGE_SIZE + 1);
    page.controller.verify();
  });

  it("offers no further page after one shorter than its size", async () => {
    vi.useFakeTimers();
    const page = await setup(fullPage("cursor_a"));
    const offeredAfterFull = !!page.loadMore();

    page.fixture.componentInstance.pager.loadMore();
    await page.answer(page.expectList(), [
      { ...userPlain("owner"), cursor: "cursor_b" },
    ]);

    expect(offeredAfterFull).toBe(true);
    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });

  it("offers no further page after a first one shorter than its size", async () => {
    vi.useFakeTimers();
    const page = await setup([{ ...userPlain("owner"), cursor: "cursor_a" }]);

    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });
});
