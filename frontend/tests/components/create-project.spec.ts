import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { CreateProjectComponent } from "src/app/projects/create/create-project.component";
import { UI_DELAY } from "src/consts/ui";
import {
  PROJECT_B_ID,
  projectBPlain,
  TEAM_ID,
  teamPlain,
  userPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { optionLabels, selectByLabel, selectedLabel } from "../helpers/taiga";
import {
  configureAppTestingModule,
  OutletStubComponent,
} from "../helpers/editor";

/**
 * Wire contract (backend/api/projects/add-project.ts):
 * POST /api/projects `{ title, pipeline, launchRequest }` → the new Project
 * without its graph; a title another Project has answers 409 with a text
 * message (packages/projects/titles.ts). `team: { _id }` shares it with one of
 * the user's Teams (GET /api/teams); left out, the project is personal.
 */
const PROJECTS_URL = "/api/projects";
const TITLE_TAKEN = "A project with this title already exists";

async function setup(teams: object[] = []) {
  seedAuthorization(userPlain());
  configureAppTestingModule(
    [
      { path: "", component: OutletStubComponent },
      {
        path: "projects",
        children: [
          { path: "new", component: CreateProjectComponent },
          { path: ":id", component: OutletStubComponent },
        ],
      },
    ],
    // the Team select renders only for a user in a Team
    { nativeSelect: teams.length > 0 },
  );
  const controller = TestBed.inject(HttpTestingController);
  const router = TestBed.inject(Router);
  const fixture = TestBed.createComponent(AppComponent);
  router.navigateByUrl("/projects/new");
  await vi.advanceTimersByTimeAsync(0);
  fixture.detectChanges();
  controller.expectOne("/api/teams").flush(teams);
  // MeManager refreshes the signed-in user, who picks the Teams
  controller.match("/api/me").forEach((r) => r.flush(userPlain()));
  fixture.detectChanges();
  const element = fixture.debugElement.query(
    By.directive(CreateProjectComponent),
  ).nativeElement as HTMLElement;
  const input = element.querySelector<HTMLInputElement>(
    "[data-testid=project-title]",
  );
  const button = element.querySelector<HTMLButtonElement>(
    "[data-testid=create-project]",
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
    fieldError: () =>
      element
        .querySelector("[data-testid=project-title-error]")
        ?.textContent.trim(),
  };
}

describe("CreateProjectComponent", () => {
  it("starts with an empty title and Create disabled", async () => {
    vi.useFakeTimers();
    const page = await setup();

    expect(page.input.value).toBe("");
    expect(page.button.disabled).toBe(true);
  });

  for (const [label, title] of [
    ["blank", "      "],
    ["short", "Shrt"],
    ["long", "x".repeat(161)],
  ]) {
    it(`keeps Create disabled for a ${label} title`, async () => {
      vi.useFakeTimers();
      const page = await setup();

      page.type(title);

      expect(page.button.disabled).toBe(true);
      expect(page.fieldError()).toBe("Use 5 to 160 characters");
    });
  }

  it("creates the project with the trimmed title and opens it", async () => {
    vi.useFakeTimers();
    const page = await setup();
    page.type("  My new project ");

    page.submit();
    const request = page.controller.expectOne(PROJECTS_URL);
    request.flush(projectBPlain());
    await page.settle();

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toMatchObject({
      title: "My new project",
      pipeline: { name: "My new project", nodes: {}, flows: {} },
      launchRequest: { nodes: {}, inputs: {} },
    });
    expect(page.router.url).toBe(`/projects/${PROJECT_B_ID}`);
    page.controller.verify();
  });

  it("disables the form while the project is being created", async () => {
    vi.useFakeTimers();
    const page = await setup();
    page.type("My new project");

    page.submit();

    expect(page.input.disabled).toBe(true);
    expect(page.button.disabled).toBe(true);
    page.controller.expectOne(PROJECTS_URL).flush(projectBPlain());
    await page.settle();
  });

  it("shows a taken title under the field and stays open", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 409");
    const page = await setup();
    page.type("Demo project");

    page.submit();
    page.controller
      .expectOne(PROJECTS_URL)
      .flush(TITLE_TAKEN, { status: 409, statusText: "Conflict" });
    await page.settle();

    expect(page.fieldError()).toBe(TITLE_TAKEN);
    expect(page.input.disabled).toBe(false);
    expect(page.button.disabled).toBe(true);
    expect(page.router.url).toBe("/projects/new");
    page.controller.verify();
  });

  it("lets another title be tried after a taken one", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 409");
    const page = await setup();
    page.type("Demo project");
    page.submit();
    page.controller
      .expectOne(PROJECTS_URL)
      .flush(TITLE_TAKEN, { status: 409, statusText: "Conflict" });
    await page.settle();

    page.type("Demo project 2");

    expect(page.fieldError()).toBeUndefined();
    expect(page.button.disabled).toBe(false);
  });

  it("shows any other failure above the form", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    const page = await setup();
    page.type("Demo project");

    page.submit();
    page.controller.expectOne(PROJECTS_URL).flush("Project quota exceeded", {
      status: 400,
      statusText: "Bad Request",
    });
    await page.settle();

    expect(page.element.querySelector("[role=alert]").textContent).toContain(
      "Project quota exceeded",
    );
    expect(page.fieldError()).toBeUndefined();
  });

  it("hides the Team picker from a user in no Team", async () => {
    vi.useFakeTimers();
    const page = await setup();

    expect(page.teamSelect()).toBeNull();
  });

  it("creates a personal project by default", async () => {
    vi.useFakeTimers();
    const page = await setup([teamPlain()]);
    page.type("My new project");

    page.submit();
    const request = page.controller.expectOne(PROJECTS_URL);
    request.flush(projectBPlain());
    await page.settle();

    expect(optionLabels(page.teamSelect())).toEqual(["Personal", "Design"]);
    expect(request.request.body).not.toHaveProperty("team");
  });

  it("creates the project in a picked Team", async () => {
    vi.useFakeTimers();
    const page = await setup([teamPlain()]);
    page.type("My new project");
    selectByLabel(page.teamSelect(), "Design");

    page.submit();
    const request = page.controller.expectOne(PROJECTS_URL);
    request.flush({
      ...projectBPlain(),
      team: { _id: TEAM_ID, name: "Design" },
    });
    await page.settle();

    expect(selectedLabel(page.teamSelect())).toBe("Design");
    expect(request.request.body).toMatchObject({ team: { _id: TEAM_ID } });
  });

  it("shows a refused Team above the form", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    const page = await setup([teamPlain()]);
    page.type("Demo project");
    selectByLabel(page.teamSelect(), "Design");

    page.submit();
    page.controller
      .expectOne(PROJECTS_URL)
      .flush("You aren't a member of this team", {
        status: 400,
        statusText: "Bad Request",
      });
    await page.settle();

    expect(page.element.querySelector("[role=alert]").textContent).toContain(
      "You aren't a member of this team",
    );
  });
});
