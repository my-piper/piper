import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import {
  EditTeamComponent,
  MEMBER_SEARCH_DEBOUNCE,
} from "src/app/teams/edit/edit-team.component";
import { UI_DELAY } from "src/consts/ui";
import { Team } from "src/models/team";
import { User } from "src/models/user";
import { toInstance } from "src/utils/models";
import { teamPlain, TEAM_ID, USER_IDS, userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import {
  configureAppTestingModule,
  OutletStubComponent,
} from "../helpers/editor";
import { chipLabels } from "../helpers/taiga";

/**
 * Wire contract (backend/api/teams/add-team.ts, update-team.ts):
 * POST /api/teams and PATCH /api/teams/:_id take `{ name, members }` and
 * answer with the saved Team; a taken name answers 409 with a text message,
 * other refusals 400 with a text message. The member picker searches
 * GET /api/users?search= (backend/api/users/list.ts).
 */
const NAME_TAKEN = "A team with this name already exists";

/** Opens `/teams/add`, or `/teams/<id>` with `team` resolved. */
async function setup(team?: Team) {
  seedAuthorization(userPlain("admin"));
  configureAppTestingModule([
    { path: "", component: OutletStubComponent },
    {
      path: "teams",
      children: [
        { path: "add", component: EditTeamComponent },
        {
          path: ":team",
          component: EditTeamComponent,
          resolve: { team: () => team },
        },
      ],
    },
  ]);
  const controller = TestBed.inject(HttpTestingController);
  const router = TestBed.inject(Router);
  const fixture = TestBed.createComponent(AppComponent);
  router.navigateByUrl(team ? `/teams/${team._id}` : "/teams/add");
  await vi.advanceTimersByTimeAsync(0);
  fixture.detectChanges();
  controller.match("/api/me").forEach((r) => r.flush(userPlain("admin")));
  const debug = fixture.debugElement.query(By.directive(EditTeamComponent));
  const component = debug.componentInstance as EditTeamComponent;
  // the members' users, as the Teams page hands them over
  component.users.set(
    (["owner", "editor"] as const).map((k) => toInstance(userPlain(k), User)),
  );
  const added: Team[] = [];
  const saved: Team[] = [];
  component.added.subscribe((t) => added.push(t));
  component.saved.subscribe((t) => saved.push(t));
  fixture.detectChanges();
  const element = debug.nativeElement as HTMLElement;
  const name = element.querySelector<HTMLInputElement>(
    "[data-testid=team-name]",
  );
  const members = element.querySelector<HTMLInputElement>(
    "[data-testid=team-members]",
  );
  const button = element.querySelector<HTMLButtonElement>(
    "[data-testid=save-team]",
  );

  return {
    fixture,
    controller,
    router,
    component,
    element,
    name,
    members,
    button,
    added,
    saved,
    type: (text: string) => {
      name.value = text;
      name.dispatchEvent(new Event("input"));
      name.dispatchEvent(new Event("blur"));
      fixture.detectChanges();
    },
    /** Opens the member picker with ArrowDown and narrows it to `search`. */
    search: (search: string) => {
      members.focus();
      members.value = search;
      members.dispatchEvent(new Event("input"));
      members.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
      fixture.detectChanges();
    },
    leave: () => {
      members.blur();
      fixture.detectChanges();
    },
    submit: () => {
      name.form.requestSubmit();
      fixture.detectChanges();
    },
    settle: async () => {
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      fixture.detectChanges();
    },
    chips: () => chipLabels(element.querySelector("tui-textfield[multi]")),
    fieldError: () =>
      element
        .querySelector("[data-testid=team-name-error]")
        ?.textContent.trim(),
  };
}

/** The member picker's options, which Taiga renders in its portal. */
function options(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      "tui-dropdown:not(.tui-leave) [tuiOption]",
    ),
  );
}

describe("EditTeamComponent", () => {
  it("starts empty with Save disabled", async () => {
    vi.useFakeTimers();
    const page = await setup();

    expect(page.name.value).toBe("");
    expect(page.chips()).toEqual([]);
    expect(page.button.disabled).toBe(true);
  });

  it("keeps Save disabled for a blank name", async () => {
    vi.useFakeTimers();
    const page = await setup();

    page.type("   ");

    expect(page.button.disabled).toBe(true);
    expect(page.fieldError()).toBe("Use 1 to 100 characters");
  });

  it("searches users by email and adds the picked one", async () => {
    vi.useFakeTimers();
    const page = await setup();
    const users = () =>
      page.controller.expectOne(
        (r) => r.method === "GET" && r.url === "/api/users",
      );
    page.members.focus();
    await vi.advanceTimersByTimeAsync(MEMBER_SEARCH_DEBOUNCE);
    const newest = users();
    newest.flush([userPlain("admin"), userPlain("owner")]);

    page.search(" adm");
    await vi.advanceTimersByTimeAsync(MEMBER_SEARCH_DEBOUNCE);
    const request = users();
    request.flush([userPlain("admin")]);
    page.fixture.detectChanges();
    const found = options().map((o) => o.textContent.trim());
    options()[0].click();
    page.fixture.detectChanges();

    expect(newest.request.params.keys()).toEqual([]);
    expect(request.request.params.keys()).toEqual(["search"]);
    expect(request.request.params.get("search")).toBe("adm");
    expect(found).toEqual(["admin@piper.test"]);
    expect(page.component.form.controls.members.value).toEqual(["user_admin"]);
    expect(page.chips()).toEqual(["admin@piper.test"]);
    page.leave();
    page.fixture.destroy();
    page.controller.verify();
  });

  it("adds a team with the trimmed name and its members", async () => {
    vi.useFakeTimers();
    const page = await setup();
    page.type("  Design ");
    page.component.form.controls.members.setValue(["user_owner"]);

    page.submit();
    const request = page.controller.expectOne("/api/teams");
    request.flush(teamPlain("Design", ["owner"]));
    await page.settle();

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({
      name: "Design",
      members: ["user_owner"],
      viewers: [],
    });
    expect(page.added.map((t) => t.name)).toEqual(["Design"]);
    expect(page.saved).toEqual([]);
    page.controller.verify();
  });

  it("shows a team's members by email and saves the edits", async () => {
    vi.useFakeTimers();
    const page = await setup(toInstance(teamPlain(), Team));

    const shown = page.chips();
    page.type("Design team");
    page.submit();
    const request = page.controller.expectOne(`/api/teams/${TEAM_ID}`);
    request.flush(teamPlain("Design team"));
    await page.settle();

    expect(shown).toEqual(["owner@piper.test", "editor@piper.test"]);
    expect(request.request.method).toBe("PATCH");
    expect(request.request.body).toEqual({
      name: "Design team",
      members: ["user_owner", "user_editor"],
      viewers: [],
    });
    expect(page.saved.map((t) => t.name)).toEqual(["Design team"]);
    page.controller.verify();
  });

  it("moves a user picked as a viewer out of the members and saves both", async () => {
    vi.useFakeTimers();
    const page = await setup(toInstance(teamPlain(), Team));
    const { members, viewers } = page.component.form.controls;

    viewers.setValue([USER_IDS.editor]);
    const moved = { members: members.value, viewers: viewers.value };
    members.setValue([USER_IDS.owner, USER_IDS.editor]);
    const back = { members: members.value, viewers: viewers.value };
    viewers.setValue([USER_IDS.editor]);
    page.submit();
    const request = page.controller.expectOne(`/api/teams/${TEAM_ID}`);
    request.flush({ ...teamPlain(), members: [USER_IDS.owner] });
    await page.settle();

    expect(moved).toEqual({
      members: [USER_IDS.owner],
      viewers: [USER_IDS.editor],
    });
    expect(back).toEqual({
      members: [USER_IDS.owner, USER_IDS.editor],
      viewers: [],
    });
    expect(request.request.body).toMatchObject({
      members: [USER_IDS.owner],
      viewers: [USER_IDS.editor],
    });
    page.controller.verify();
  });

  it("shows a team's viewers by email", async () => {
    vi.useFakeTimers();
    const page = await setup(
      toInstance(
        { ...teamPlain("Design", ["owner"]), viewers: [USER_IDS.editor] },
        Team,
      ),
    );

    expect(page.component.form.controls.viewers.value).toEqual([
      USER_IDS.editor,
    ]);
    page.controller.verify();
  });

  it("shows a taken name under the field and stays open", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 409");
    const page = await setup();
    page.type("Design");

    page.submit();
    page.controller
      .expectOne("/api/teams")
      .flush(NAME_TAKEN, { status: 409, statusText: "Conflict" });
    await page.settle();

    expect(page.fieldError()).toBe(NAME_TAKEN);
    expect(page.name.disabled).toBe(false);
    expect(page.button.disabled).toBe(true);
    expect(page.added).toEqual([]);
    page.controller.verify();
  });

  it("shows any other refusal above the form", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    const page = await setup();
    page.type("Design");

    page.submit();
    page.controller.expectOne("/api/teams").flush("Unknown users: user_gone", {
      status: 400,
      statusText: "Bad Request",
    });
    await page.settle();

    expect(
      page.element.querySelector("[data-testid=team-error]").textContent,
    ).toContain("Unknown users: user_gone");
    expect(page.fieldError()).toBeUndefined();
    expect(page.button.disabled).toBe(false);
    page.controller.verify();
  });

  it("returns to the teams on Cancel without saving", async () => {
    vi.useFakeTimers();
    const page = await setup();

    Array.from(
      page.element.querySelectorAll<HTMLButtonElement>("footer button"),
    )
      .find((b) => b.textContent.trim() === "Cancel")
      .click();
    await vi.advanceTimersByTimeAsync(0);

    expect(page.router.url).toBe("/teams");
    expect(page.added).toEqual([]);
    page.controller.verify();
  });
});
