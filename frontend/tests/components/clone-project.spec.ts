import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { CloneProjectComponent } from "src/app/projects/clone/clone-project.component";
import { UI_DELAY } from "src/consts/ui";
import {
  PROJECT_A_ID,
  PROJECT_B_ID,
  projectAPlain,
  projectBPlain,
  TEAM_ID,
  teamPlain,
  UserKind,
  userPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { selectByLabel } from "../helpers/taiga";
import {
  configureAppTestingModule,
  OutletStubComponent,
} from "../helpers/editor";

/**
 * Wire contract (backend/api/projects/clone-project.ts):
 * POST /api/projects/:id/clone `{ title, team? }` → the clone without its
 * graph; a title another Project of the user has answers 409. The source is
 * read with GET /api/projects/:id; its owner and admins keep its secrets.
 */
const SOURCE_URL = `/api/projects/${PROJECT_A_ID}`;
const CLONE_URL = `${SOURCE_URL}/clone`;
const TITLE_TAKEN = "A project with this title already exists";

async function setup(
  user: UserKind = "owner",
  teams: object[] = [],
  source = projectAPlain(),
) {
  seedAuthorization(userPlain(user));
  configureAppTestingModule(
    [
      { path: "", component: OutletStubComponent },
      {
        path: "projects",
        children: [
          { path: "clone/:id", component: CloneProjectComponent },
          { path: ":id", component: OutletStubComponent },
        ],
      },
    ],
    { nativeSelect: teams.length > 0 },
  );
  const controller = TestBed.inject(HttpTestingController);
  const router = TestBed.inject(Router);
  const fixture = TestBed.createComponent(AppComponent);
  router.navigateByUrl(`/projects/clone/${PROJECT_A_ID}`);
  await vi.advanceTimersByTimeAsync(0);
  fixture.detectChanges();
  controller.expectOne(SOURCE_URL).flush(source);
  controller.expectOne("/api/teams").flush(teams);
  fixture.detectChanges();
  const element = fixture.debugElement.query(
    By.directive(CloneProjectComponent),
  ).nativeElement as HTMLElement;
  const input = element.querySelector<HTMLInputElement>(
    "[data-testid=project-title]",
  );
  const button = element.querySelector<HTMLButtonElement>(
    "[data-testid=clone-project]",
  );

  return {
    controller,
    router,
    element,
    input,
    button,
    type: (title: string) => {
      input.value = title;
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("blur"));
      fixture.detectChanges();
    },
    submit: () => {
      input.form.requestSubmit();
      fixture.detectChanges();
    },
    settle: async () => {
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      fixture.detectChanges();
    },
    teamSelect: () =>
      element.querySelector<HTMLSelectElement>("[data-testid=project-team]"),
    secretsNote: () =>
      element.querySelector("[data-testid=clone-secrets-note]"),
    fieldError: () =>
      element
        .querySelector("[data-testid=project-title-error]")
        ?.textContent.trim(),
  };
}

describe("CloneProjectComponent", () => {
  it("proposes the source's title with (copy)", async () => {
    vi.useFakeTimers();
    const page = await setup();

    expect(page.input.value).toBe("Project A (copy)");
    expect(page.button.disabled).toBe(false);
  });

  it("clones with the trimmed title as a personal project and opens the clone", async () => {
    vi.useFakeTimers();
    const page = await setup();
    page.type("  My clone ");

    page.submit();
    const request = page.controller.expectOne(CLONE_URL);
    request.flush(projectBPlain());
    await page.settle();

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({ title: "My clone" });
    expect(page.router.url).toBe(`/projects/${PROJECT_B_ID}`);
  });

  it("clones into a picked Team", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", [teamPlain()]);
    selectByLabel(page.teamSelect(), "Design");

    page.submit();
    const request = page.controller.expectOne(CLONE_URL);
    request.flush(projectBPlain());
    await page.settle();

    expect(request.request.body).toEqual({
      title: "Project A (copy)",
      team: { _id: TEAM_ID },
    });
  });

  it("shows a taken title under the field and stays open", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 409");
    const page = await setup();

    page.submit();
    page.controller
      .expectOne(CLONE_URL)
      .flush(TITLE_TAKEN, { status: 409, statusText: "Conflict" });
    await page.settle();

    expect(page.fieldError()).toBe(TITLE_TAKEN);
    expect(page.input.disabled).toBe(false);
    expect(page.router.url).toBe(`/projects/clone/${PROJECT_A_ID}`);
  });

  it("cuts a long title so the proposal stays valid", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", [], {
      ...projectAPlain(),
      title: "😀".repeat(80),
    });

    expect(page.input.value).toBe(`${"😀".repeat(76)} (copy)`);
    expect(page.button.disabled).toBe(false);
  });

  it("keeps Clone disabled for a short title", async () => {
    vi.useFakeTimers();
    const page = await setup();

    page.type("Shrt");

    expect(page.button.disabled).toBe(true);
    expect(page.fieldError()).toBe("Use 5 to 160 characters");
  });

  for (const [user, shown] of [
    ["owner", false],
    ["admin", false],
    ["editor", true],
  ] as [UserKind, boolean][]) {
    it(`${shown ? "tells" : "doesn't tell"} the ${user} that secrets aren't copied`, async () => {
      vi.useFakeTimers();
      const page = await setup(user);

      expect(!!page.secretsNote()).toBe(shown);
    });
  }
});
