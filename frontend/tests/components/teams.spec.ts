import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { TeamsComponent } from "src/app/teams/teams.component";
import { UI_DELAY } from "src/consts/ui";
import {
  Plain,
  teamPlain,
  TEAM_ID,
  USER_IDS,
  userPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";
import { dialogButton, openDialog, popupRoot } from "../helpers/taiga";

/**
 * GET /api/teams lists the Teams and GET /api/users?ids= the users their
 * member IDs resolve to (backend/api/teams, backend/api/users).
 */
async function setup(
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
  await vi.advanceTimersByTimeAsync(UI_DELAY);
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
async function clickDelete(page: Awaited<ReturnType<typeof setup>>) {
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

describe("TeamsComponent", () => {
  it("lists teams with their members' emails and counts", async () => {
    vi.useFakeTimers();
    const page = await setup();

    expect(page.column(1)).toEqual(["Design", "Research"]);
    // user_editor is missing from the users, so it shows by ID
    expect(page.column(2)).toEqual([
      "owner@piper.test, user_editor",
      "admin@piper.test",
    ]);
    expect(page.column(3)).toEqual(["2 members", "1 member"]);
    page.controller.verify();
  });

  it("shows a team's viewers under its members and counts them", async () => {
    vi.useFakeTimers();
    const page = await setup([
      { ...teamPlain("Design", ["owner"]), viewers: [USER_IDS.admin] },
    ]);

    const viewers = page.element
      .querySelector("[data-testid=team-viewers]")
      ?.textContent.trim();

    expect(viewers).toBe("Viewers: admin@piper.test");
    expect(page.column(3)).toEqual(["1 member · 1 viewer"]);
    page.controller.verify();
  });

  it("links Create to the add form and each team to its edit form", async () => {
    vi.useFakeTimers();
    const page = await setup();

    const create = page.element.querySelector(".app-container header a");
    const edit = page.element.querySelector("tbody tr a.edit");

    expect(create.textContent).toContain("Create");
    expect(create.getAttribute("href")).toMatch(/\/add$/);
    expect(edit.getAttribute("href")).toMatch(new RegExp(`/${TEAM_ID}$`));
    page.controller.verify();
  });

  it("asks only for the members' users, each once", async () => {
    vi.useFakeTimers();
    const page = await setup([
      teamPlain("Design", ["owner", "admin"]),
      teamPlain("Research", ["admin"], "team_research"),
    ]);

    const { params } = page.usersRequest.request;

    expect(params.keys()).toEqual(["ids"]);
    expect(params.get("ids")).toBe("user_owner,user_admin");
    page.controller.verify();
  });

  it("asks for at most 100 members' users per request", async () => {
    vi.useFakeTimers();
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
  });

  it("doesn't ask for users when no team has members", async () => {
    vi.useFakeTimers();
    const page = await setup([teamPlain("Design", [])]);

    expect(page.column(1)).toEqual(["Design"]);
    page.controller.verify();
  });

  it("deletes a team after the confirmation", async () => {
    vi.useFakeTimers();
    const page = await setup();

    await clickDelete(page);
    page.controller.expectNone(`/api/teams/${TEAM_ID}`);
    const question = openDialog().textContent;
    dialogButton("Delete").click();
    const request = page.controller.expectOne(`/api/teams/${TEAM_ID}`);
    request.flush(null, { status: 204, statusText: "No Content" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(question).toContain("Delete team?");
    expect(question).toContain("«Design» will be deleted");
    expect(request.request.method).toBe("DELETE");
    expect(page.column(1)).toEqual(["Research"]);
    page.controller.verify();
  });

  it("keeps the team when the deletion is cancelled", async () => {
    vi.useFakeTimers();
    const page = await setup();

    const render = await clickDelete(page);
    dialogButton("Cancel").click();
    await render();

    page.controller.expectNone(`/api/teams/${TEAM_ID}`);
    expect(page.column(1)).toEqual(["Design", "Research"]);
    page.controller.verify();
  });

  it("says so when there are no teams", async () => {
    vi.useFakeTimers();
    const page = await setup([]);

    expect(page.element.querySelector("tbody tr.empty").textContent).toContain(
      "No teams yet",
    );
    page.controller.verify();
  });

  it("shows a failed load in the error dialog", async () => {
    vi.useFakeTimers();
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
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
    root.detectChanges();

    expect(openDialog().textContent).toContain("You aren't admin");
    controller.verify();
  });
});
