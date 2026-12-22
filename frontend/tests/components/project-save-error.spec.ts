import { CommonModule, NgTemplateOutlet } from "@angular/common";
import { Component, inject } from "@angular/core";
import { By } from "@angular/platform-browser";
import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import {
  provideTaiga,
  TuiButton,
  TuiDataList,
  TuiDialog,
  TuiDropdown,
  TuiIcon,
} from "@taiga-ui/core";
import { TuiBadge, TuiInputInline, TuiTabs } from "@taiga-ui/kit";
import {
  provideRouter,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from "@angular/router";
import { RouterTestingHarness } from "@angular/router/testing";
import { routerFeatures } from "src/app/app.config";
import { ProjectComponent } from "src/app/project/project.component";
import { saveProjectGuard } from "src/guards/save-project.guard";
import { CanPipe } from "src/pipes/can";
import { IsPipe } from "src/pipes/is";
import { NodeExecution } from "src/enums/node-execution";
import { NodeEnvironment } from "src/models/node";
import { ProjectManager } from "src/services/project.manager";
import { TopbarService } from "src/services/topbar.service";
import { UI_DELAY } from "src/consts/ui";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { LockBadgeComponent } from "src/app/lock-badge/lock-badge.component";
import { TeamBadgeComponent } from "src/app/team-badge/team-badge.component";
import { RELOAD_PAGE } from "src/providers/navigate";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { LengthPipe } from "src/pipes/length.pipe";
import { Pipeline } from "src/models/pipeline";
import { ProjectAccess } from "src/models/project";
import { toInstance, toPlain } from "src/utils/models";
import { projectA } from "../fixtures/models";
import { AUTOSAVE_DELAY } from "../helpers/project-manager";
import {
  launchEndedEventPlain,
  PATCH_PROJECT_URL,
  patchResponsePlain,
  PROJECT_A_ID,
  revisionConflict,
  schemaInvalid,
  suggestionPlain,
  TEAM_ID,
  userPlain,
  viewerAccessPlain,
} from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { dialogButton } from "../helpers/taiga";
import { openDialog, popupRoot } from "../helpers/taiga";
import { provideSocketDouble, SocketDouble } from "../helpers/socket";
import {
  ERRORS_REFETCH_DELAY,
  ProjectErrorsFeed,
} from "src/services/project-errors-feed";

const NODE_UPDATES_URL = `/api/projects/${PROJECT_A_ID}/check-node-updates`;
const SUGGESTIONS_URL = `/api/projects/${PROJECT_A_ID}/suggestions`;
/** The Errors tab's badge counts the failed Launches of the last 24 hours. */
const isTodayStats = (r: { url: string }) => r.url === "/api/projects/stats";

describe("ProjectComponent save errors", () => {
  /** Shows the page's top bar like AppLayoutComponent does. */
  @Component({
    template: `<ng-container [ngTemplateOutlet]="topbar.content()" />
      <router-outlet />`,
    imports: [NgTemplateOutlet, RouterOutlet],
  })
  class TopbarHostComponent {
    readonly topbar = inject(TopbarService);
  }

  async function render(
    team?: { _id: string; name: string },
    access?: ProjectAccess,
  ) {
    seedAuthorization(userPlain("owner"));
    const project = projectA();
    project.team = team;
    project.access = access;
    const reloadPage = vi.fn();
    TestBed.configureTestingModule({
      imports: [
        CommonModule,
        ReactiveFormsModule,
        RouterLink,
        RouterLinkActive,
        RouterOutlet,
        TuiButton,
        TuiIcon,
        ...TuiDataList,
        ...TuiDropdown,
        TuiBadge,
        TuiInputInline,
        ...TuiTabs,
        ErrorDialogComponent,
        TeamBadgeComponent,
        LockBadgeComponent,
        TuiDialog,
        ProjectComponent,
        CanPipe,
        IsPipe,
        LengthPipe,
        I18nPipe,
      ],
      providers: [
        provideTaiga(),
        provideTestConfig(),
        { provide: RELOAD_PAGE, useValue: reloadPage },
        provideSocketDouble(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter(
          [
            {
              path: "",
              component: TopbarHostComponent,
              children: [
                {
                  path: "projects/:id",
                  component: ProjectComponent,
                  canDeactivate: [saveProjectGuard],
                  resolve: {
                    project: () => {
                      TestBed.inject(ProjectManager).project = project;
                      return project;
                    },
                  },
                },
                { path: "elsewhere", children: [] },
              ],
            },
          ],
          ...routerFeatures,
        ),
      ],
    });
    const controller = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const root = popupRoot();
    return { harness, root, controller, project, reloadPage };
  }

  /**
   * Answers the shell's and the Updates and Suggestions tabs' requests. Pass the harness after
   * a save: the node updates resource asks again on the next change detection.
   */
  function flushBackground(
    controller: HttpTestingController,
    harness?: RouterTestingHarness,
  ) {
    harness?.detectChanges();
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
    controller.match(isTodayStats).forEach((r) => r.flush([]));
    // a later save cancels the request of an earlier one
    controller
      .match(NODE_UPDATES_URL)
      .filter((r) => !r.cancelled)
      .forEach((r) => r.flush(null));
    flushSuggestions(controller);
  }

  function flushSuggestions(
    controller: HttpTestingController,
    suggestions: object[] = [],
  ) {
    controller
      .match(SUGGESTIONS_URL)
      .filter((r) => !r.cancelled)
      .forEach((r) => r.flush({ days: 7, suggestions }));
  }

  it("shows a failed save, keeps the project and recovers on retry", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const { harness, root, controller, project } = await render();
    harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
    await vi.advanceTimersByTimeAsync(0);
    flushBackground(controller);
    harness.detectChanges();
    const manager = TestBed.inject(ProjectManager);
    project.pipeline.nodes.get("node_one").arrange.x = 640;
    const invalid = schemaInvalid();

    manager.kick();
    controller
      .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
      .flush(invalid.body, invalid);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    harness.detectChanges();
    root.detectChanges();
    const message = openDialog()?.textContent;
    (
      openDialog().querySelector("button[tuiButton]") as HTMLButtonElement
    ).click();
    harness.detectChanges();
    const dismissed = (
      harness.fixture.debugElement.query(By.directive(ProjectComponent))
        .componentInstance as ProjectComponent
    ).error();
    manager.kick();
    controller
      .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
      .flush(patchResponsePlain("rev_a_2"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    flushBackground(controller, harness);
    harness.detectChanges();

    expect(message).toContain("Pipeline schema invalid");
    expect(dismissed).toBeNull();
    expect(manager.project).toBe(project);
    expect(project.revision).toBe("rev_a_2");
    expect(manager.status()).toBe("saved");
    expect(
      (harness.fixture.nativeElement as HTMLElement)
        .querySelector("[data-testid=project-save-status]")
        ?.getAttribute("data-status"),
    ).toBe("saved");
    controller.verify();
  });

  /** Opens the project and saves an edit that the server finds stale. */
  async function saveStale() {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    const page = await render();
    page.harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
    await vi.advanceTimersByTimeAsync(0);
    flushBackground(page.controller);
    page.harness.detectChanges();
    const manager = TestBed.inject(ProjectManager);
    page.project.pipeline.nodes.get("node_one").arrange.x = 640;
    const conflict = revisionConflict("rev_server");
    manager.kick();
    page.controller
      .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
      .flush(conflict.body, conflict);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.harness.detectChanges();
    page.root.detectChanges();
    return { ...page, manager };
  }

  it("asks to reload when someone else saved the project first", async () => {
    vi.useFakeTimers();
    const { harness, controller, manager, reloadPage } = await saveStale();
    const message = document
      .querySelector("[data-testid=project-stale]")
      ?.textContent.replace(/\s+/g, " ")
      .trim();

    dialogButton("Reload").click();
    harness.detectChanges();

    expect(message).toContain(
      "This project was changed by someone else. Reload to get the latest version.",
    );
    expect(reloadPage).toHaveBeenCalledTimes(1);
    expect(manager.project).toBeNull();
    expect(manager.status()).toBeNull();
    controller.verify();
  });

  it("keeps the project unsaved when the reload message is closed", async () => {
    vi.useFakeTimers();
    const { harness, controller, manager, reloadPage } = await saveStale();

    dialogButton("Close").click();
    harness.detectChanges();
    const component = harness.fixture.debugElement.query(
      By.directive(ProjectComponent),
    ).componentInstance as ProjectComponent;

    expect(component.staleOpen()).toBe(false);
    expect(component.error()).toBeFalsy();
    expect(reloadPage).not.toHaveBeenCalled();
    expect(manager.stale()).toBe(true);
    expect(
      (harness.fixture.nativeElement as HTMLElement)
        .querySelector("[data-testid=project-save-status]")
        ?.getAttribute("data-status"),
    ).toBe("error");
    controller.verify();
  });

  it("shows the project's Team next to its name", async () => {
    vi.useFakeTimers();
    const { harness, controller } = await render({
      _id: TEAM_ID,
      name: "Design",
    });
    harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
    await vi.advanceTimersByTimeAsync(0);
    flushBackground(controller);
    harness.detectChanges();

    const crumbs = (harness.fixture.nativeElement as HTMLElement).querySelector(
      "[data-testid=project-crumbs]",
    );
    expect(
      crumbs.querySelector("[data-testid=team-badge]")?.textContent.trim(),
    ).toBe("Design");
    controller.verify();
  });
  it("shows a viewer of the project's Team its name read-only and no settings", async () => {
    vi.useFakeTimers();
    const { harness, root, controller } = await render(
      { _id: TEAM_ID, name: "Design" },
      toInstance(viewerAccessPlain(), ProjectAccess),
    );
    harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
    await vi.advanceTimersByTimeAsync(0);
    flushBackground(controller);
    harness.detectChanges();

    const crumbs = (harness.fixture.nativeElement as HTMLElement).querySelector(
      "[data-testid=project-crumbs]",
    );
    crumbs
      .querySelector<HTMLButtonElement>("[data-testid=project-menu]")
      .click();
    harness.detectChanges();
    root.detectChanges();
    await vi.advanceTimersByTimeAsync(0);

    expect({
      settings: document.querySelector("[data-testid=project-settings]"),
      badge: crumbs
        .querySelector("[data-testid=project-view-only]")
        ?.textContent.trim(),
      name: crumbs.querySelector<HTMLInputElement>("[data-testid=project-name]")
        .disabled,
      clone: !!document.querySelector("[data-testid=project-clone]"),
    }).toEqual({ settings: null, badge: "View only", name: true, clone: true });
    controller.verify();
  });

  it("shows a pipeline replaced elsewhere in the top bar and saves a rename made there", async () => {
    vi.useFakeTimers();
    const { harness, controller, project } = await render();
    harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
    await vi.advanceTimersByTimeAsync(0);
    flushBackground(controller);
    harness.detectChanges();
    const manager = TestBed.inject(ProjectManager);
    const nameInput = () =>
      (harness.fixture.nativeElement as HTMLElement).querySelector(
        "[data-testid=project-name]",
      ) as HTMLInputElement;
    // what the YAML tab does: a new Pipeline instance replaces the old one
    project.pipeline = toInstance(
      { ...toPlain(project.pipeline), name: "Replaced in YAML" },
      Pipeline,
    );
    manager.markDirty();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    controller
      .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
      .flush(patchResponsePlain("rev_a_2"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    flushBackground(controller);
    harness.detectChanges();
    const shown = nameInput().value;

    nameInput().value = "Renamed in top bar";
    nameInput().dispatchEvent(new Event("input"));
    await vi.advanceTimersByTimeAsync(300);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    controller
      .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_2"))
      .flush(patchResponsePlain("rev_a_3"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    flushBackground(controller, harness);

    expect(shown).toBe("Replaced in YAML");
    expect(project.pipeline.name).toBe("Renamed in top bar");
    expect(project.revision).toBe("rev_a_3");
    controller.verify();
  });

  describe("tab badges", () => {
    /** The badge of the section tab with the given text, if it shows one. */
    function tabBadge(harness: RouterTestingHarness, tab: string) {
      const link = Array.from(
        (harness.fixture.nativeElement as HTMLElement).querySelectorAll(
          "a[tuiTab]",
        ),
      ).find((a) => a.textContent.includes(tab));
      return link?.querySelector("[tuiBadge]")?.textContent.trim() ?? null;
    }

    it("shows the Suggestions tab with its count until a save leaves none", async () => {
      vi.useFakeTimers();
      const { harness, controller, project } = await render();
      harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();
      flushSuggestions(controller, [suggestionPlain()]);
      flushBackground(controller);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();
      const before = tabBadge(harness, "Suggestions");

      project.pipeline.nodes.get("node_one").execution = NodeExecution.deferred;
      TestBed.inject(ProjectManager).kick();
      controller
        .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
        .flush(patchResponsePlain("rev_a_2"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      harness.detectChanges();
      const reloading = tabBadge(harness, "Suggestions");
      flushBackground(controller, harness);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();

      expect(before).toBe("1");
      expect(reloading).toBe("1");
      expect(
        harness.fixture.nativeElement.querySelector(
          "[data-testid=project-suggestions-tab]",
        ),
      ).toBeNull();
      controller.verify();
    });

    it("counts the nodes with a newer catalog version, again after a save", async () => {
      vi.useFakeTimers();
      const { harness, controller, project } = await render();
      harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
      await vi.advanceTimersByTimeAsync(0);
      controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
      harness.detectChanges();
      controller
        .expectOne(NODE_UPDATES_URL)
        .flush({ updates: { node_one: { current: {}, updated: {} } } });
      controller.expectOne(isTodayStats).flush([]);
      flushSuggestions(controller);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();
      const before = tabBadge(harness, "Updates");

      project.pipeline.nodes.get("node_one").arrange.x = 640;
      TestBed.inject(ProjectManager).kick();
      controller
        .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
        .flush(patchResponsePlain("rev_a_2"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      harness.detectChanges();
      controller.expectOne(NODE_UPDATES_URL).flush({ updates: {} });
      flushSuggestions(controller);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();

      expect(before).toBe("1");
      expect(tabBadge(harness, "Updates")).toBeNull();
      controller.verify();
    });

    it("counts the failed launches of the last 24 hours on the Errors tab", async () => {
      vi.useFakeTimers();
      const { harness, controller } = await render();
      harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
      await vi.advanceTimersByTimeAsync(0);
      controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
      harness.detectChanges();
      controller.expectOne(NODE_UPDATES_URL).flush(null);
      flushSuggestions(controller);

      const stats = controller.expectOne(isTodayStats);
      stats.flush([
        {
          project: PROJECT_A_ID,
          runs: 5,
          succeeded: 2,
          failed: 3,
          interrupted: 0,
          successRate: 0.4,
          avgDurationMs: 1000,
          lastRunAt: "2026-11-09T10:00:00.000Z",
        },
      ]);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();

      expect(stats.request.params.getAll("projects")).toEqual([PROJECT_A_ID]);
      expect(stats.request.params.get("period")).toBe("24h");
      expect(tabBadge(harness, "Errors")).toBe("3");
      controller.verify();
    });

    it("counts the failed launches again 10 s after launches fail", async () => {
      vi.useFakeTimers();
      const { harness, controller } = await render();
      harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
      await vi.advanceTimersByTimeAsync(0);
      flushBackground(controller, harness);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();
      const socket = TestBed.inject(SocketDouble);

      socket.receive(
        "launch_ended",
        launchEndedEventPlain("launch_a", "error"),
      );
      await vi.advanceTimersByTimeAsync(ERRORS_REFETCH_DELAY);
      harness.detectChanges();
      const stats = controller.expectOne(isTodayStats);
      stats.flush([
        {
          project: PROJECT_A_ID,
          runs: 1,
          succeeded: 0,
          failed: 1,
          interrupted: 0,
          successRate: 0,
          avgDurationMs: 1000,
          lastRunAt: "2026-11-09T10:00:00.000Z",
        },
      ]);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();

      expect(tabBadge(harness, "Errors")).toBe("1");
    });

    it("counts the failed launches again when the Errors view refreshes", async () => {
      vi.useFakeTimers();
      const { harness, controller } = await render();
      harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
      await vi.advanceTimersByTimeAsync(0);
      flushBackground(controller, harness);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();
      const feed = harness.fixture.debugElement
        .query(By.directive(ProjectComponent))
        .injector.get(ProjectErrorsFeed);

      feed.refresh();
      harness.detectChanges();

      expect(controller.match(isTodayStats)).toHaveLength(1);
    });

    it("shows no badge on the Errors tab without failed launches", async () => {
      vi.useFakeTimers();
      const { harness, controller } = await render();
      harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
      await vi.advanceTimersByTimeAsync(0);
      flushBackground(controller);
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();

      expect(tabBadge(harness, "Errors")).toBeNull();
    });

    it("counts the environment variables the nodes read as they change", async () => {
      vi.useFakeTimers();
      const { harness, controller, project } = await render();
      harness.navigateByUrl(`/projects/${PROJECT_A_ID}`);
      await vi.advanceTimersByTimeAsync(0);
      flushBackground(controller);
      harness.detectChanges();
      const before = tabBadge(harness, "Environment");

      project.pipeline.nodes.get("node_one").environment = new Map([
        ["API_KEY", new NodeEnvironment({ description: "Key" })],
      ]);
      TestBed.inject(ProjectManager).updates.next(null);
      harness.detectChanges();

      expect(before).toBeNull();
      expect(tabBadge(harness, "Environment")).toBe("1");
    });
  });
});
