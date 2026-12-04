import { HttpTestingController } from "@angular/common/http/testing";
import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { TeamsComponent } from "src/app/teams/teams.component";
import { UI_DELAY } from "src/consts/ui";
import { Plain, teamPlain, TEAM_ID, userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule, finish } from "../helpers/editor";
import { dialogButton, openDialog, popupRoot } from "../helpers/taiga";
import { useZonelessChangeDetection } from "../helpers/zoneless";

/**
 * GET /api/teams lists the Teams and GET /api/users?ids= the users their
 * member IDs resolve to (backend/api/teams, backend/api/users).
 */
function setup(
  teams: Plain[] = [
    teamPlain(),
    teamPlain("Research", ["admin"], "team_research"),
  ],
  users: Plain[] = [userPlain("owner"), userPlain("admin")],
) {
  seedAuthorization(userPlain("admin"));
  configureAppTestingModule([{ path: "teams", children: [] }]);
  const fixture = TestBed.createComponent(TeamsComponent);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain("admin")));
  controller
    .expectOne((r) => r.method === "GET" && r.url === "/api/teams")
    .flush(teams);
  const members = new Set(teams.flatMap((t) => t["members"] as string[]));
  const usersRequest =
    members.size > 0
      ? controller.expectOne(
          (r) => r.method === "GET" && r.url === "/api/users",
        )
      : null;
  usersRequest?.flush(users);
  tick(UI_DELAY);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  const column = (n: number) =>
    Array.from(element.querySelectorAll(`tbody tr td:nth-child(${n})`)).map(
      (td) => td.textContent.trim(),
    );
  return { fixture, controller, element, column, usersRequest };
}

/**
 * Clicks the first row's Delete and renders the confirmation. Returns a
 * function that renders the page and the dialog again.
 */
function clickDelete(page: ReturnType<typeof setup>) {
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

describe("TeamsComponent", () => {
  useZonelessChangeDetection();

  it("lists teams with their members' emails and counts", fakeAsync(() => {
    const page = setup();

    expect(page.column(1)).toEqual(["Design", "Research"]);
    // user_engineer is missing from the users, so it shows by ID
    expect(page.column(2)).toEqual([
      "owner@piper.test, user_engineer",
      "admin@piper.test",
    ]);
    expect(page.column(3)).toEqual(["2", "1"]);
    page.controller.verify();
    finish();
  }));

  it("links Create to the add form and each team to its edit form", fakeAsync(() => {
    const page = setup();

    const create = page.element.querySelector(".app-container header a");
    const edit = page.element.querySelector("tbody tr a.edit");

    expect(create.textContent).toContain("Create");
    expect(create.getAttribute("href")).toMatch(/\/add$/);
    expect(edit.getAttribute("href")).toMatch(new RegExp(`/${TEAM_ID}$`));
    page.controller.verify();
    finish();
  }));

  it("asks only for the members' users, each once", fakeAsync(() => {
    const page = setup([
      teamPlain("Design", ["owner", "admin"]),
      teamPlain("Research", ["admin"], "team_research"),
    ]);

    const { params } = page.usersRequest.request;

    expect(params.keys()).toEqual(["ids"]);
    expect(params.get("ids")).toBe("user_owner,user_admin");
    page.controller.verify();
    finish();
  }));

  it("asks for at most 100 members' users per request", fakeAsync(() => {
    seedAuthorization(userPlain("admin"));
    configureAppTestingModule([{ path: "teams", children: [] }]);
    const fixture = TestBed.createComponent(TeamsComponent);
    fixture.detectChanges();
    const controller = TestBed.inject(HttpTestingController);
    controller.match("/api/me").forEach((r) => r.flush(userPlain("admin")));
    const ids = Array.from({ length: 101 }, (_, i) => `user_${i}`);

    controller
      .expectOne("/api/teams")
      .flush([{ ...teamPlain(), members: ids }]);
    const requests = controller.match((r) => r.url === "/api/users");
    requests.forEach((r) => r.flush([]));

    expect(requests.map((r) => r.request.params.get("ids"))).toEqual([
      ids.slice(0, 100).join(","),
      ids.slice(100).join(","),
    ]);
    controller.verify();
    finish();
  }));

  it("doesn't ask for users when no team has members", fakeAsync(() => {
    const page = setup([teamPlain("Design", [])]);

    expect(page.column(1)).toEqual(["Design"]);
    page.controller.verify();
    finish();
  }));

  it("deletes a team after the confirmation", fakeAsync(() => {
    const page = setup();

    clickDelete(page);
    page.controller.expectNone(`/api/teams/${TEAM_ID}`);
    const question = openDialog().textContent;
    dialogButton("Delete").click();
    const request = page.controller.expectOne(`/api/teams/${TEAM_ID}`);
    request.flush(null, { status: 204, statusText: "No Content" });
    tick(UI_DELAY);
    page.fixture.detectChanges();

    expect(question).toContain("Delete team?");
    expect(question).toContain("«Design» will be deleted");
    expect(request.request.method).toBe("DELETE");
    expect(page.column(1)).toEqual(["Research"]);
    page.controller.verify();
    finish();
  }));

  it("keeps the team when the deletion is cancelled", fakeAsync(() => {
    const page = setup();

    const render = clickDelete(page);
    dialogButton("Cancel").click();
    render();

    page.controller.expectNone(`/api/teams/${TEAM_ID}`);
    expect(page.column(1)).toEqual(["Design", "Research"]);
    page.controller.verify();
    finish();
  }));

  it("says so when there are no teams", fakeAsync(() => {
    const page = setup([]);

    expect(page.element.querySelector("tbody tr.empty").textContent).toContain(
      "No teams yet",
    );
    page.controller.verify();
    finish();
  }));

  it("shows a failed load in the error dialog", fakeAsync(() => {
    expectConsoleError("Process HTTP error 400");
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule([{ path: "teams", children: [] }]);
    const fixture = TestBed.createComponent(TeamsComponent);
    const root = popupRoot();
    fixture.detectChanges();
    const controller = TestBed.inject(HttpTestingController);
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));

    controller.expectOne("/api/teams").flush([teamPlain()]);
    controller
      .expectOne((r) => r.url === "/api/users")
      .flush("You aren't admin", { status: 400, statusText: "Bad Request" });
    tick(UI_DELAY);
    fixture.detectChanges();
    root.detectChanges();

    expect(openDialog().textContent).toContain("You aren't admin");
    controller.verify();
    finish();
  }));
});
