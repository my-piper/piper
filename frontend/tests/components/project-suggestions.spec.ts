import { HttpTestingController } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { ProjectSuggestionsComponent } from "src/app/project-suggestions/project-suggestions.component";
import { SCRIPT_NODE_SOURCE } from "src/models/node";
import { Project, ProjectAccess } from "src/models/project";
import { ProjectSuggestionsStore } from "src/services/project-suggestions-store";
import { toInstance } from "src/utils/models";
import { projectA } from "../fixtures/models";
import {
  Plain,
  PROJECT_A_ID,
  suggestionPlain,
  UserKind,
  userPlain,
  viewerAccessPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import { configureAppTestingModule } from "../helpers/editor";

const SUGGESTIONS_URL = `/api/projects/${PROJECT_A_ID}/suggestions`;

describe("ProjectSuggestionsComponent", () => {
  let fixture: ComponentFixture<AppComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;
  let me: Plain;

  async function setup(
    user: UserKind = "owner",
    project: Project = projectA(),
  ) {
    seedAuthorization(userPlain(user));
    configureAppTestingModule([
      {
        path: "projects/:id/suggestions",
        component: ProjectSuggestionsComponent,
        // the project page provides it and tells it the project
        providers: [
          {
            provide: ProjectSuggestionsStore,
            useFactory: () => {
              const store = new ProjectSuggestionsStore();
              store.project.set(PROJECT_A_ID);
              return store;
            },
          },
        ],
        data: { project },
      },
    ]);
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AppComponent);
    element = fixture.nativeElement;
    TestBed.inject(Router).navigateByUrl(
      `/projects/${PROJECT_A_ID}/suggestions`,
    );
    me = userPlain(user);
    await settle();
  }

  /** Renders what arrived and answers the user, asked for with the rows too. */
  async function settle() {
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    controller.match("/api/me").forEach((r) => r.flush(me));
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
  }

  async function answer(suggestions: Plain[]) {
    controller.expectOne(SUGGESTIONS_URL).flush({ days: 7, suggestions });
    await settle();
  }

  function all(testId: string): string[] {
    return Array.from(element.querySelectorAll(`[data-testid=${testId}]`)).map(
      (el) => el.textContent.replace(/\s+/g, " ").trim(),
    );
  }

  afterEach(() => controller.verify());

  it("lists each node with both types and the numbers behind the suggestion", async () => {
    vi.useFakeTimers();
    await setup();

    await answer([
      suggestionPlain(),
      suggestionPlain({
        node: "node_two",
        current: "rapid",
        suggested: "regular",
        reason: "near_limit",
        currentLimitMs: 3_000,
        suggestedLimitMs: 20_000,
        calls: 40,
        timeouts: 0,
        p95DurationMs: 2_600,
        maxDurationMs: 2_900,
      }),
      suggestionPlain({
        node: "node_gone",
        current: "protracted",
        suggested: "deferred",
        reason: "fast",
        currentLimitMs: 300_000,
        calls: 120,
        timeouts: 0,
        maxDurationMs: 12_000,
      }),
    ]);

    expect(all("suggestion-type")).toEqual([
      "Regular → Deferred",
      "Rapid → Regular",
      "Protracted → Deferred",
    ]);
    const reasons = Array.from(
      element.querySelectorAll("[data-testid=suggestion-reason]"),
    ).map((el) => el.firstChild.textContent.trim());
    expect(reasons).toEqual([
      "12 of 340 calls timed out at 20 s. A timeout fails the whole launch.",
      "The slowest 5% of its calls take 2.6s or more, close to the 3 s limit.",
      "Each of 120 calls took 12s or less. Deferred allows 60 s and starts more calls per minute.",
    ]);
    expect(all("suggestions-summary")[0]).toContain("last 7 days");
  });

  it("links a node to its drawer on the canvas, unless it is gone", async () => {
    vi.useFakeTimers();
    await setup();

    await answer([suggestionPlain(), suggestionPlain({ node: "node_gone" })]);

    const [known, gone] = Array.from(
      element.querySelectorAll("[data-testid=suggestion-node]"),
    );
    expect(known.querySelector("a").getAttribute("href")).toBe(
      `/projects/${PROJECT_A_ID}/(right:nodes/node_one)`,
    );
    expect(gone.textContent.trim()).toBe("node_gone");
    expect(gone.querySelector("a")).toBeNull();
  });

  it.each([
    { user: "owner" as const, access: undefined, yaml: 1 },
    { user: "editor" as const, access: undefined, yaml: 0 },
    { user: "owner" as const, access: viewerAccessPlain(), yaml: 0 },
  ])(
    "offers the YAML for a catalog node $yaml times to $user",
    async ({ user, access, yaml }) => {
      vi.useFakeTimers();
      const project = projectA();
      project.access = access && toInstance(access, ProjectAccess);
      await setup(user, project);

      await answer([suggestionPlain()]);

      expect(all("suggestion-catalog")).toHaveLength(1);
      expect(all("suggestion-yaml")).toHaveLength(yaml);
    },
  );

  it("has no catalog note for a Script Node", async () => {
    vi.useFakeTimers();
    const project = projectA();
    project.pipeline.nodes.get("node_one").source = SCRIPT_NODE_SOURCE;
    await setup("owner", project);

    await answer([suggestionPlain()]);

    expect(all("suggestion")).toHaveLength(1);
    expect(all("suggestion-catalog")).toEqual([]);
  });

  it("says when there is nothing to suggest", async () => {
    vi.useFakeTimers();
    await setup();

    await answer([]);

    expect(all("suggestions-empty")).toHaveLength(1);
    expect(all("suggestions")).toEqual([]);
  });

  it("shows why the suggestions could not be loaded", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 500");
    await setup();

    controller
      .expectOne(SUGGESTIONS_URL)
      .flush("Broken", { status: 500, statusText: "Server Error" });
    await settle();

    expect(all("suggestions-error")).toHaveLength(1);
    expect(all("suggestions-empty")).toEqual([]);
  });
});
