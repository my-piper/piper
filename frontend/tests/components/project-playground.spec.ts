import { HttpTestingController } from "@angular/common/http/testing";
import {
  Component,
  ChangeDetectionStrategy,
  getDebugNode,
} from "@angular/core";
import { NgControl } from "@angular/forms";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, Router } from "@angular/router";
import { BehaviorSubject } from "rxjs";
import { AppComponent } from "src/app/app.component";
import { PlayWithProjectComponent } from "src/app/play-with-project/play-with-project.component";
import { ProjectPlaygroundComponent } from "src/app/project-playground/project-playground.component";
import { Launch } from "src/models/launch";
import { Project } from "src/models/project";
import { PipelineLaunchedSignal } from "src/models/signals/launch";
import { SignalsService } from "src/services/signals.service";
import { toInstance } from "src/utils/models";
import { launchResponsePlain } from "../fixtures/launch-results";
import {
  PROJECT_A_ID,
  PROJECT_B_ID,
  projectAPlain,
  projectBPlain,
  schemaInvalid,
  smallGraphPipeline,
  userPlain,
  viewerAccessPlain,
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule } from "../helpers/editor";
import { expectConsoleError } from "../helpers/console";
import { iconName, isLoading, openDialog, popupRoot } from "../helpers/taiga";
import { bindRouteData } from "../helpers/component";
import { attachTopbar } from "../helpers/topbar";

/**
 * POST /api/projects/:_id/launch merges this body into the stored launch
 * request (backend/api/projects/launch-project.ts).
 */
const UI_DELAY = 250;

/** Pipeline inputs of every scalar type with stored values that are falsy. */
function playgroundProject(base = projectAPlain()): Project {
  const pipeline = smallGraphPipeline() as Record<string, unknown>;
  const flows = { f: { to: "node_one", input: "prompt" } };
  pipeline["inputs"] = {
    topic: { order: 1, title: "Topic", type: "string", required: true, flows },
    flag: { order: 2, title: "Flag", type: "boolean", default: true, flows },
    count: { order: 3, title: "Count", type: "integer", default: 5, flows },
    label: {
      order: 4,
      title: "Label",
      type: "string",
      default: "fallback",
      flows,
    },
    note: { order: 5, title: "Note", type: "string", flows },
  };
  return toInstance(
    {
      ...base,
      pipeline,
      launchRequest: {
        inputs: { topic: "Cats", flag: false, count: 0, label: "" },
        nodes: {},
      },
    },
    Project,
  );
}

describe("ProjectPlaygroundComponent", () => {
  let fixture: ComponentFixture<ProjectPlaygroundComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  let routeData: BehaviorSubject<{
    project: Project;
  }>;

  function create(project: Project) {
    routeData.next({ project });
    fixture = TestBed.createComponent(ProjectPlaygroundComponent);
    bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
    element = fixture.nativeElement;
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  function setup(project = playgroundProject()) {
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule();
    routeData = new BehaviorSubject({ project });
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: { data: routeData },
    });
    controller = TestBed.inject(HttpTestingController);
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
    return create(project);
  }

  /** The control of the pipeline input `id`, whose form control is named after it. */
  function field(id: string): HTMLInputElement {
    const host = Array.from(element.querySelectorAll("app-edit-input")).find(
      (e) => getDebugNode(e)?.injector.get(NgControl, null)?.name === id,
    );
    return host?.querySelector("input, textarea");
  }

  function type(id: string, value: string) {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
  }

  function runButton(): HTMLButtonElement {
    return element.querySelector("[data-testid=play-run]");
  }

  afterEach(() => controller.verify());

  it("restores stored values, keeping explicit false, zero and empty string", async () => {
    vi.useFakeTimers();
    const playground = await setup();

    const values = playground.inputsGroup.getRawValue();

    expect(values).toEqual({
      topic: "Cats",
      flag: false,
      count: 0,
      label: "",
      note: null,
    });
    expect(field("topic").value).toBe("Cats");
    expect(field("flag").checked).toBe(false);
    expect(field("count").value).toBe("0");
  });

  it("falls back to defaults only for absent values", async () => {
    vi.useFakeTimers();
    const project = playgroundProject();
    project.launchRequest.inputs.clear();
    const playground = await setup(project);

    const values = playground.inputsGroup.getRawValue();

    expect(values).toEqual({
      topic: null,
      flag: true,
      count: 5,
      label: "fallback",
      note: null,
    });
  });

  it("draws an input's icon, named in the pipeline, from the Piper icon set", async () => {
    vi.useFakeTimers();
    const project = playgroundProject();
    project.pipeline.inputs.get("topic").icon = "text_generation";
    await setup(project);

    const label = Array.from(element.querySelectorAll("label")).find((l) =>
      l.textContent.includes("Topic"),
    );
    const icon = label.querySelector("tui-icon");

    expect(iconName(icon)).toBe("text_generation");
    expect(getComputedStyle(icon).getPropertyValue("--t-icon-start")).toContain(
      "data:image/svg+xml",
    );
  });

  it("draws no icon for a name outside the Piper icon set, such as a URL", async () => {
    vi.useFakeTimers();
    const project = playgroundProject();
    project.pipeline.inputs.get("topic").icon =
      "https://tracker.example/pixel.svg";
    await setup(project);

    const label = Array.from(element.querySelectorAll("label")).find((l) =>
      l.textContent.includes("Topic"),
    );

    expect(label.querySelector("tui-icon")).toBeNull();
  });

  it("does not submit while a required input is empty", async () => {
    vi.useFakeTimers();
    await setup();

    type("topic", "");
    runButton().click();

    expect(runButton().disabled).toBe(true);
    expect(controller.match((r) => r.url.endsWith("/launch")).length).toBe(0);
  });

  it("keeps Run off for a viewer of the project's Team and says why", async () => {
    vi.useFakeTimers();
    await setup(
      playgroundProject({ ...projectAPlain(), access: viewerAccessPlain() }),
    );

    runButton().click();

    expect(runButton().disabled).toBe(true);
    expect(
      element.querySelector("[data-testid=play-view-only]")?.textContent,
    ).toContain("Viewers can't launch");
    expect(controller.match((r) => r.url.endsWith("/launch")).length).toBe(0);
  });

  it("launches with the form values and announces the launch", async () => {
    vi.useFakeTimers();
    await setup();
    const signals: unknown[] = [];
    TestBed.inject(SignalsService).feed.subscribe((s) => signals.push(s));
    type("topic", "Dogs");

    runButton().click();
    fixture.detectChanges();
    const request = controller.expectOne(
      `/api/projects/${PROJECT_A_ID}/launch`,
    );
    const busy = isLoading(runButton());
    request.flush(launchResponsePlain());
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(request.request.body.options).toEqual({ bucket: "artefacts" });
    expect(request.request.body.inputs).toEqual({
      topic: "Dogs",
      flag: false,
      count: 0,
      label: "",
      note: null,
    });
    expect(busy).toBe(true);
    expect(isLoading(runButton())).toBe(false);
    const launched = signals.find(
      (s) => s instanceof PipelineLaunchedSignal,
    ) as PipelineLaunchedSignal;
    expect(launched.launch).toBeInstanceOf(Launch);
    expect(launched.launch._id).toBe("launch_one");
  });

  it("shows launch errors with their details and resets progress", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    await setup();
    const root = popupRoot();
    const { status, statusText, body } = schemaInvalid();

    runButton().click();
    controller
      .expectOne(`/api/projects/${PROJECT_A_ID}/launch`)
      .flush(body, { status, statusText });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
    root.detectChanges();

    const dialog = openDialog();
    expect(dialog.textContent).toContain("Pipeline schema invalid");
    expect(dialog.textContent).toContain("must have required property");
    expect(fixture.componentInstance.launching()).toBe(false);
  });

  it("stores edits per project and restores them for the same project only", async () => {
    vi.useFakeTimers();
    await setup();
    type("topic", "Stored topic");
    fixture.destroy();

    const again = create(playgroundProject());
    const restored = again.inputsGroup.getRawValue() as Record<string, unknown>;
    fixture.destroy();
    const other = create(playgroundProject(projectBPlain()));
    const isolated = other.inputsGroup.getRawValue() as Record<string, unknown>;

    expect(restored["topic"]).toBe("Stored topic");
    expect(isolated["topic"]).toBe("Cats");
    expect(localStorage.getItem(PROJECT_B_ID)).toBeNull();
  });

  it("does not write playground edits into the project's launch request", async () => {
    vi.useFakeTimers();
    const project = playgroundProject();
    await setup(project);

    type("topic", "Edited");

    expect(project.launchRequest.inputs.get("topic")).toBe("Cats");
    expect(project.launchRequest.options).toBeUndefined();
  });

  it("resets to the project's values with its Reset button, keeping explicit falsy values", async () => {
    vi.useFakeTimers();
    const playground = await setup();
    type("topic", "Changed");
    type("count", "7");

    element.querySelector<HTMLButtonElement>("footer button.reset").click();
    fixture.detectChanges();

    expect(localStorage.getItem(PROJECT_A_ID)).toBeNull();
    expect(playground.inputsGroup.getRawValue()).toEqual({
      topic: "Cats",
      flag: false,
      count: 0,
      label: "",
      note: null,
    });
  });

  it("fills the form from window.play and holds the calling button for a second", async () => {
    vi.useFakeTimers();
    const playground = await setup();
    const button = document.createElement("button");
    const play = (
      window as unknown as {
        play: (data: object, element?: HTMLElement) => void;
      }
    ).play;

    play({ topic: "Birds" }, button);
    const busy = [button.classList.contains("busy"), button.disabled];
    await vi.advanceTimersByTimeAsync(1_000);

    expect(playground.inputsGroup.getRawValue()).toEqual(
      expect.objectContaining({ topic: "Birds" }),
    );
    expect(busy).toEqual([true, true]);
    expect([button.classList.contains("busy"), button.disabled]).toEqual([
      false,
      false,
    ]);
  });

  it("removes its window.play hook when destroyed", async () => {
    vi.useFakeTimers();
    await setup();
    const hook = (
      window as unknown as {
        play?: unknown;
      }
    ).play;

    fixture.destroy();

    expect(typeof hook).toBe("function");
    expect(
      (
        window as unknown as {
          play?: unknown;
        }
      ).play,
    ).toBeUndefined();
  });
});

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  template: "<p>launches</p>",
})
class LaunchesOutletStubComponent {}

describe("PlayWithProjectComponent", () => {
  let controller: HttpTestingController;

  async function setup() {
    const project = playgroundProject();
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule([
      {
        path: "play/:id",
        component: PlayWithProjectComponent,
        resolve: { project: () => project },
        children: [{ path: "", component: LaunchesOutletStubComponent }],
      },
      { path: "elsewhere", component: LaunchesOutletStubComponent },
    ]);
    controller = TestBed.inject(HttpTestingController);
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(AppComponent);
    bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
    router.navigateByUrl(`/play/${PROJECT_A_ID}`);
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
    const { topbar, detectChanges } = attachTopbar(fixture);
    return { fixture, router, project, topbar, detectChanges };
  }

  afterEach(() => controller.verify());

  it("loads the project summary into the comments badge", async () => {
    vi.useFakeTimers();
    const { topbar, detectChanges } = await setup();

    controller
      .expectOne(`/api/projects/${PROJECT_A_ID}/summary`)
      .flush({ comments: 3 });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    detectChanges();

    const sections = topbar.querySelector("[data-testid=play-sections]");
    const comments = Array.from(sections.querySelectorAll("a")).find((a) =>
      a.textContent.includes("Comments"),
    );
    expect(comments.querySelector("[tuiBadge]").textContent.trim()).toBe("3");
  });

  it("puts breadcrumbs, the editor link and the sections in the app top bar", async () => {
    vi.useFakeTimers();
    const { fixture, topbar, detectChanges } = await setup();
    controller.expectOne(`/api/projects/${PROJECT_A_ID}/summary`).flush({});
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    detectChanges();

    const crumbs = topbar.querySelector("[data-testid=play-crumbs]");
    const links = Array.from(crumbs.querySelectorAll("tui-breadcrumbs a")).map(
      (a) => [a.textContent.trim(), a.getAttribute("href")],
    );
    const tabs = Array.from(
      topbar.querySelectorAll("[data-testid=play-sections] a[tuiTab]"),
    ).map((a) => a.textContent.trim());
    const element = fixture.nativeElement as HTMLElement;
    expect(links).toEqual([["Pipelines", "/projects"]]);
    expect(crumbs.querySelector("[aria-current=page]").textContent.trim()).toBe(
      "Project A",
    );
    expect(
      topbar
        .querySelector("[data-testid=play-open-editor]")
        .getAttribute("href"),
    ).toBe(`/projects/${PROJECT_A_ID}`);
    expect(tabs).toEqual(["README", "Scheme", "Launches", "Comments"]);
    expect(element.querySelector("app-play-with-project h1")).toBeNull();
  });

  it("clears its part of the top bar when it is left", async () => {
    vi.useFakeTimers();
    const { router, topbar, detectChanges } = await setup();
    controller.expectOne(`/api/projects/${PROJECT_A_ID}/summary`).flush({});
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    router.navigateByUrl("/elsewhere");
    await vi.advanceTimersByTimeAsync(0);
    detectChanges();

    expect(topbar.querySelector("[data-testid=play-crumbs]")).toBeNull();
  });

  it("returns to the launches list when a launch is announced", async () => {
    vi.useFakeTimers();
    const { router } = await setup();
    controller.expectOne(`/api/projects/${PROJECT_A_ID}/summary`).flush({});
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    router.navigateByUrl(`/play/${PROJECT_A_ID}`);
    await vi.advanceTimersByTimeAsync(0);
    const navigate = vi.spyOn(router, "navigate");

    TestBed.inject(SignalsService).emit(
      new PipelineLaunchedSignal(toInstance(launchResponsePlain(), Launch)),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(vi.mocked(navigate).mock.lastCall[0]).toEqual(["./"]);
  });

  it("ignores launch announcements after it is destroyed", async () => {
    vi.useFakeTimers();
    const { router } = await setup();
    controller.expectOne(`/api/projects/${PROJECT_A_ID}/summary`).flush({});
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    router.navigateByUrl("/elsewhere");
    await vi.advanceTimersByTimeAsync(0);
    const navigate = vi.spyOn(router, "navigate");

    TestBed.inject(SignalsService).emit(
      new PipelineLaunchedSignal(toInstance(launchResponsePlain(), Launch)),
    );
    await vi.advanceTimersByTimeAsync(0);

    expect(navigate).not.toHaveBeenCalled();
    expect(router.url).toBe("/elsewhere");
  });
});
