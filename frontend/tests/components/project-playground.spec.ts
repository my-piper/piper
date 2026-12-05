import { HttpTestingController } from "@angular/common/http/testing";
import {
  Component,
  ChangeDetectionStrategy,
  getDebugNode,
} from "@angular/core";
import { NgControl } from "@angular/forms";
import {
  ComponentFixture,
  fakeAsync,
  TestBed,
  tick,
} from "@angular/core/testing";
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
} from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule, finish } from "../helpers/editor";
import { expectConsoleError } from "../helpers/console";
import { iconName, isLoading, openDialog, popupRoot } from "../helpers/taiga";
import { bindRouteData } from "../helpers/component";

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
    return element.querySelector("footer button[tuiButton].fluid");
  }

  afterEach(() => controller.verify());

  it("restores stored values, keeping explicit false, zero and empty string", fakeAsync(() => {
    const playground = setup();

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
    finish();
  }));

  it("falls back to defaults only for absent values", fakeAsync(() => {
    const project = playgroundProject();
    project.launchRequest.inputs.clear();
    const playground = setup(project);

    const values = playground.inputsGroup.getRawValue();

    expect(values).toEqual({
      topic: null,
      flag: true,
      count: 5,
      label: "fallback",
      note: null,
    });
    finish();
  }));

  it("draws an input's icon, named in the pipeline, from the Piper icon set", fakeAsync(() => {
    const project = playgroundProject();
    project.pipeline.inputs.get("topic").icon = "text_generation";
    setup(project);

    const label = Array.from(element.querySelectorAll("label")).find((l) =>
      l.textContent.includes("Topic"),
    );
    const icon = label.querySelector("tui-icon");

    expect(iconName(icon)).toBe("text_generation");
    expect(getComputedStyle(icon).getPropertyValue("--t-icon-start")).toContain(
      "data:image/svg+xml",
    );
    finish();
  }));

  it("draws no icon for a name outside the Piper icon set, such as a URL", fakeAsync(() => {
    const project = playgroundProject();
    project.pipeline.inputs.get("topic").icon =
      "https://tracker.example/pixel.svg";
    setup(project);

    const label = Array.from(element.querySelectorAll("label")).find((l) =>
      l.textContent.includes("Topic"),
    );

    expect(label.querySelector("tui-icon")).toBeNull();
    finish();
  }));

  it("does not submit while a required input is empty", fakeAsync(() => {
    setup();

    type("topic", "");
    runButton().click();

    expect(runButton().disabled).toBe(true);
    expect(controller.match((r) => r.url.endsWith("/launch")).length).toBe(0);
    finish();
  }));

  it("launches with the form values and announces the launch", fakeAsync(() => {
    setup();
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
    tick(UI_DELAY);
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
    finish();
  }));

  it("shows launch errors with their details and resets progress", fakeAsync(() => {
    expectConsoleError("Process HTTP error 400");
    setup();
    const root = popupRoot();
    const { status, statusText, body } = schemaInvalid();

    runButton().click();
    controller
      .expectOne(`/api/projects/${PROJECT_A_ID}/launch`)
      .flush(body, { status, statusText });
    tick(UI_DELAY);
    fixture.detectChanges();
    root.detectChanges();

    const dialog = openDialog();
    expect(dialog.textContent).toContain("Pipeline schema invalid");
    expect(dialog.textContent).toContain("must have required property");
    expect(fixture.componentInstance.launching()).toBe(false);
    finish();
  }));

  it("stores edits per project and restores them for the same project only", fakeAsync(() => {
    setup();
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
    finish();
  }));

  it("does not write playground edits into the project's launch request", fakeAsync(() => {
    const project = playgroundProject();
    setup(project);

    type("topic", "Edited");

    expect(project.launchRequest.inputs.get("topic")).toBe("Cats");
    expect(project.launchRequest.options).toBeUndefined();
    finish();
  }));

  it("resets to the project's values with its Reset button, keeping explicit falsy values", fakeAsync(() => {
    const playground = setup();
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
    finish();
  }));

  it("fills the form from window.play and holds the calling button for a second", fakeAsync(() => {
    const playground = setup();
    const button = document.createElement("button");
    const play = (
      window as unknown as {
        play: (data: object, element?: HTMLElement) => void;
      }
    ).play;

    play({ topic: "Birds" }, button);
    const busy = [button.classList.contains("busy"), button.disabled];
    tick(1_000);

    expect(playground.inputsGroup.getRawValue()).toEqual(
      expect.objectContaining({ topic: "Birds" }),
    );
    expect(busy).toEqual([true, true]);
    expect([button.classList.contains("busy"), button.disabled]).toEqual([
      false,
      false,
    ]);
    finish();
  }));

  it("removes its window.play hook when destroyed", fakeAsync(() => {
    setup();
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
    finish();
  }));
});

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  template: "<p>launches</p>",
})
class LaunchesOutletStubComponent {}

describe("PlayWithProjectComponent", () => {
  let controller: HttpTestingController;

  function setup() {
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
    tick();
    fixture.detectChanges();
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
    return { fixture, router, project };
  }

  afterEach(() => controller.verify());

  it("loads the project summary into the comments badge", fakeAsync(() => {
    const { fixture } = setup();

    controller
      .expectOne(`/api/projects/${PROJECT_A_ID}/summary`)
      .flush({ comments: 3 });
    tick(UI_DELAY);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector("h1").textContent).toContain("Project A");
    expect(element.querySelector("[tuiBadge]").textContent.trim()).toBe("3");
    finish();
  }));

  it("returns to the launches list when a launch is announced", fakeAsync(() => {
    const { router } = setup();
    controller.expectOne(`/api/projects/${PROJECT_A_ID}/summary`).flush({});
    tick(UI_DELAY);
    router.navigateByUrl(`/play/${PROJECT_A_ID}`);
    tick();
    const navigate = vi.spyOn(router, "navigate");

    TestBed.inject(SignalsService).emit(
      new PipelineLaunchedSignal(toInstance(launchResponsePlain(), Launch)),
    );
    tick();

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(vi.mocked(navigate).mock.lastCall[0]).toEqual(["./"]);
    finish();
  }));

  it("ignores launch announcements after it is destroyed", fakeAsync(() => {
    const { router } = setup();
    controller.expectOne(`/api/projects/${PROJECT_A_ID}/summary`).flush({});
    tick(UI_DELAY);
    router.navigateByUrl("/elsewhere");
    tick();
    const navigate = vi.spyOn(router, "navigate");

    TestBed.inject(SignalsService).emit(
      new PipelineLaunchedSignal(toInstance(launchResponsePlain(), Launch)),
    );
    tick();

    expect(navigate).not.toHaveBeenCalled();
    expect(router.url).toBe("/elsewhere");
    finish();
  }));
});
