import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import type { Provider } from "@angular/core";
import {
  ActivatedRouteSnapshot,
  provideRouter,
  Router,
  RouterStateSnapshot,
  UrlTree,
  Navigation,
} from "@angular/router";
import { TuiDialogService } from "@taiga-ui/core";
import { Observable, of } from "rxjs";
import { anonymousGuard } from "src/guards/anonymous.guard";
import { shouldCheckReadmeGuard } from "src/guards/pipeline-readme";
import { saveProjectGuard } from "src/guards/save-project.guard";
import { unsavedYamlGuard } from "src/guards/unsaved-yaml.guard";
import { ProjectComponent } from "src/app/project/project.component";
import { EditPipelineYamlComponent } from "src/app/edit-pipeline-yaml/edit-pipeline-yaml.component";
import { signinNeededGuard } from "src/guards/signin.guard";
import { LoadFailure } from "src/providers/navigation-error";
import { ProjectManager } from "src/services/project.manager";
import { UI_DELAY } from "src/consts/ui";
import { projectA } from "../../fixtures/models";
import {
  PATCH_PROJECT_URL,
  patchResponsePlain,
  PROJECT_A_ID,
  revisionConflict,
  userPlain,
} from "../../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../../helpers/config";
import { expectConsoleError } from "../../helpers/console";
import { inInjectionContext } from "../../helpers/injection";

function setup(providers: Provider[] = []) {
  TestBed.configureTestingModule({
    providers: [
      ...providers,
      provideTestConfig(),
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
    ],
  });
  return {
    router: TestBed.inject(Router),
    controller: TestBed.inject(HttpTestingController),
  };
}

/** Dialogs that record each label asked and answer it with `answer`. */
function dialogsAnswering(answer: boolean, asked: string[]) {
  return {
    open: (_content: unknown, { label }: { label: string }) => {
      asked.push(label);
      return of(answer);
    },
  };
}

function snapshot(params: Record<string, string>) {
  return { params } as unknown as ActivatedRouteSnapshot;
}

describe("route guards", () => {
  describe("anonymousGuard", () => {
    it("lets anonymous users through", () => {
      setup();

      const result = inInjectionContext(anonymousGuard)();

      expect(result).toBe(true);
    });

    it("redirects signed-in users home", () => {
      seedAuthorization(userPlain("owner"));
      const { router } = setup();

      const result = inInjectionContext(anonymousGuard)();

      expect(router.serializeUrl(result as UrlTree)).toBe("/");
    });
  });

  describe("signinNeededGuard", () => {
    it("lets signed-in users through", () => {
      seedAuthorization(userPlain("owner"));
      setup();

      const result = inInjectionContext(signinNeededGuard)(snapshot({}), {
        url: "/environment",
      } as RouterStateSnapshot);

      expect(result).toBe(true);
    });

    it("redirects anonymous users to login, remembering the page", () => {
      const { router } = setup();
      const state = { url: "/environment?tab=1" } as RouterStateSnapshot;

      const result = inInjectionContext(signinNeededGuard)(snapshot({}), state);

      expect(result).toBeInstanceOf(UrlTree);
      expect(router.serializeUrl(result as UrlTree)).toBe(
        "/login?returnUrl=%2Fenvironment%3Ftab%3D1",
      );
    });

    it("redirects to plain login when there is no page to return to", () => {
      const { router } = setup();
      const state = { url: "/" } as RouterStateSnapshot;

      const result = inInjectionContext(signinNeededGuard)(snapshot({}), state);

      expect(router.serializeUrl(result as UrlTree)).toBe("/login");
    });
  });

  describe("shouldCheckReadmeGuard", () => {
    it("shows the readme once per project, then lets the user through", () => {
      const { router } = setup();
      const guard = inInjectionContext(shouldCheckReadmeGuard);

      const first = guard(snapshot({ id: "p1" }));
      const second = guard(snapshot({ id: "p1" }));
      const other = guard(snapshot({ id: "p2" }));

      expect(router.serializeUrl(first as UrlTree)).toBe("/play/p1/readme");
      expect(second).toBe(true);
      expect(other).toBeInstanceOf(UrlTree);
    });
  });

  describe("saveProjectGuard", () => {
    /** `leave` is the answer to "Leave without saving?", when it is asked. */
    function prepare(leave = false) {
      const asked: string[] = [];
      const { controller } = setup([
        { provide: TuiDialogService, useValue: dialogsAnswering(leave, asked) },
      ]);
      const manager = TestBed.inject(ProjectManager);
      const project = projectA();
      manager.project = project;
      const guard = inInjectionContext(saveProjectGuard);
      return { controller, manager, project, guard, asked };
    }

    function decide(
      guard: (component: ProjectComponent | null) => Observable<boolean>,
      component: ProjectComponent | null = {} as ProjectComponent,
    ) {
      const decisions: boolean[] = [];
      const subscription = guard(component).subscribe((d) => decisions.push(d));
      return { decisions, subscription };
    }

    it("does not ask again when the project page is gone (#1106)", () => {
      const { manager, guard, asked } = prepare(false);
      manager.project = null;

      const { decisions } = decide(guard, null);

      expect(decisions).toEqual([true]);
      expect(asked).toEqual([]);
    });

    it("asks before leaving a crashed page whose edits can't be saved (#1111)", async () => {
      vi.useFakeTimers();
      expectConsoleError("more fresh version");
      const { controller, manager, project, guard, asked } = prepare(true);
      project.pipeline.nodes.get("node_one").arrange.x = 777;
      manager.markDirty();
      const conflict = revisionConflict();

      const { decisions } = decide(guard, null);
      controller
        .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
        .flush(conflict.body, conflict);
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(asked).toEqual(["Leave without saving?"]);
      expect(decisions).toEqual([true]);
      expect(manager.pending()).toBe(false);
    });

    it("lets the router open the error page though edits are pending (#1111)", () => {
      vi.useFakeTimers();
      const { manager, guard, asked } = prepare(false);
      manager.markDirty();
      vi.spyOn(TestBed.inject(Router), "currentNavigation").mockReturnValue({
        extras: { info: new LoadFailure(new Error("page bug"), true) },
      } as Navigation);

      const { decisions } = decide(guard, null);

      expect(decisions).toEqual([true]);
      expect(asked).toEqual([]);
    });

    it("permits navigation immediately when nothing changed", async () => {
      vi.useFakeTimers();
      const { controller, manager, guard } = prepare();

      const { decisions } = decide(guard);

      expect(decisions).toEqual([true]);
      expect(manager.project).toBeNull();
      controller.verify();
    });

    it("saves pending edits and permits navigation only after success", async () => {
      vi.useFakeTimers();
      const { controller, manager, project, guard } = prepare();
      project.pipeline.nodes.get("node_one").arrange.x = 777;

      const { decisions } = decide(guard);
      const req = controller.expectOne(
        PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"),
      );
      const beforeResponse = [...decisions];
      req.flush(patchResponsePlain("rev_a_2"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(req.request.method).toBe("PATCH");
      expect(req.request.body.pipeline).toBeDefined();
      expect(beforeResponse).toEqual([]);
      expect(decisions).toEqual([true]);
      expect(project.revision).toBe("rev_a_2");
      expect(manager.project).toBeNull();
      controller.verify();
    });

    it("stays when saving fails and the user keeps the edits, then retries", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "error").mockReturnValue(undefined);
      const { controller, manager, project, guard, asked } = prepare(false);
      project.pipeline.nodes.get("node_one").arrange.x = 777;
      const conflict = revisionConflict();

      const first = decide(guard);
      controller
        .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
        .flush(conflict.body, conflict);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      const afterFailure = [...first.decisions];
      const status = manager.status();
      first.subscription.unsubscribe();
      const retry = decide(guard);
      controller
        .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
        .flush(patchResponsePlain("rev_a_2"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(afterFailure).toEqual([false]);
      expect(asked).toEqual(["Leave without saving?"]);
      expect(status).toBe("error");
      expect(manager.error().message).toContain("more fresh version");
      expect(retry.decisions).toEqual([true]);
      expect(manager.project).toBeNull();
      controller.verify();
    });

    it("leaves without the edits when saving fails and the user confirms", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, "error").mockReturnValue(undefined);
      const { controller, manager, project, guard, asked } = prepare(true);
      project.pipeline.nodes.get("node_one").arrange.x = 777;
      const conflict = revisionConflict();

      const { decisions } = decide(guard);
      controller
        .expectOne(PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"))
        .flush(conflict.body, conflict);
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      expect(asked).toEqual(["Leave without saving?"]);
      expect(decisions).toEqual([true]);
      expect(manager.project).toBeNull();
      controller.verify();
    });

    it("saves edits made while an autosave is in flight before navigating", async () => {
      vi.useFakeTimers();
      const { controller, manager, project, guard } = prepare();
      project.pipeline.nodes.get("node_one").arrange.x = 100;
      manager.kick();
      const inFlight = controller.expectOne(
        PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_1"),
      );
      project.pipeline.nodes.get("node_one").arrange.x = 200;

      const { decisions } = decide(guard);
      inFlight.flush(patchResponsePlain("rev_a_2"));
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      const followUp = controller.match(
        PATCH_PROJECT_URL(PROJECT_A_ID, "rev_a_2"),
      );
      followUp.forEach((r) => r.flush(patchResponsePlain("rev_a_3")));
      await vi.advanceTimersByTimeAsync(UI_DELAY);

      await vi.runOnlyPendingTimersAsync();

      expect(followUp.length).toBe(1);
      expect(decisions).toEqual([true]);
      controller.verify();
    });
  });
  describe("unsavedYamlGuard", () => {
    /** `discard` is the answer to "Discard unsaved YAML?", when it is asked. */
    function decide(unsaved: boolean, discard: boolean) {
      const asked: string[] = [];
      setup([
        {
          provide: TuiDialogService,
          useValue: dialogsAnswering(discard, asked),
        },
      ]);
      const guard = inInjectionContext(unsavedYamlGuard);
      const component = { unsaved } as unknown as EditPipelineYamlComponent;
      const decisions: boolean[] = [];

      guard(component).subscribe((d) => decisions.push(d));

      return { decisions, asked };
    }

    it("lets the user leave without asking when everything is saved", () => {
      const { decisions, asked } = decide(false, false);

      expect(decisions).toEqual([true]);
      expect(asked).toEqual([]);
    });

    it("leaves unsaved text behind when the user discards it", () => {
      const { decisions, asked } = decide(true, true);

      expect(decisions).toEqual([true]);
      expect(asked).toEqual(["Discard unsaved YAML?"]);
    });

    it("lets the user leave when the tab is gone (#1106)", () => {
      setup([
        { provide: TuiDialogService, useValue: dialogsAnswering(false, []) },
      ]);
      const guard = inInjectionContext(unsavedYamlGuard);
      const decisions: boolean[] = [];

      guard(null).subscribe((d) => decisions.push(d));

      expect(decisions).toEqual([true]);
    });

    it("stays with unsaved text when the user keeps it", () => {
      const { decisions } = decide(true, false);

      expect(decisions).toEqual([false]);
    });
  });
});
