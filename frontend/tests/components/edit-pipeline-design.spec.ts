import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import {
  ComponentFixture,
  fakeAsync,
  TestBed,
  tick,
} from "@angular/core/testing";
import { UI_DELAY } from "src/consts/ui";
import { ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, provideRouter } from "@angular/router";
import { provideTaiga } from "@taiga-ui/core";
import { of } from "rxjs";
import { EditPipelineDesignComponent } from "src/app/edit-pipeline-design/edit-pipeline-design.component";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { projectA } from "../fixtures/models";
import { revisionConflict } from "../fixtures/plain";
import { expectConsoleError } from "../helpers/console";
import { provideTestConfig } from "../helpers/config";
import { finish } from "../helpers/editor";
import { chipLabels, typeChip } from "../helpers/taiga";
import { bindRouteData } from "../helpers/component";

/**
 * Route data: `project`. The tab edits the Pipeline's name, description,
 * tags and version, and the name also becomes the Project's title; the
 * change reaches the backend through the regular project autosave
 * (`ProjectManager.markDirty`), so the tab never calls the API itself.
 * `backend/schemas/pipeline.json` requires a name of 5 to 160 characters and
 * a version.
 */
describe("EditPipelineDesignComponent", () => {
  let fixture: ComponentFixture<EditPipelineDesignComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;
  let markDirty: ReturnType<typeof vi.spyOn>;

  function setup(project: Project = projectA()) {
    TestBed.configureTestingModule({
      imports: [ReactiveFormsModule, EditPipelineDesignComponent],
      providers: [
        provideTaiga(),
        provideTestConfig(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { data: of({ project }) } },
      ],
    });
    controller = TestBed.inject(HttpTestingController);
    const manager = TestBed.inject(ProjectManager);
    manager.project = project;
    markDirty = vi.spyOn(manager, "markDirty").mockImplementation(() => {});
    fixture = TestBed.createComponent(EditPipelineDesignComponent);
    bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
    element = fixture.nativeElement;
    fixture.detectChanges();
    return project;
  }

  /** Saves a renamed pipeline, then answers its PATCH with `failure`. */
  function failSave(
    manager: ProjectManager,
    failure: { status: number; statusText: string; body: string },
  ) {
    expectConsoleError(`Process HTTP error ${failure.status}`);
    manager.project.pipeline.name = "renamed_pipeline";
    manager.kick();
    tick(UI_DELAY);
    controller
      .expectOne((r) => r.method === "PATCH")
      .flush(failure.body, failure);
    tick(UI_DELAY);
    fixture.detectChanges();
  }

  function field<T extends HTMLElement>(name: string): T {
    return element.querySelector<T>(`[formControlName=${name}]`);
  }

  function type(name: string, value: string) {
    const input = field<HTMLInputElement>(name);
    input.value = value;
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
  }

  function addTag(tag: string) {
    typeChip(field("tags"), tag);
    fixture.detectChanges();
  }

  function chips() {
    return chipLabels(element);
  }

  afterEach(() => controller.verify());

  it("shows the pipeline's name, description, tags and version", fakeAsync(() => {
    setup();

    expect(field<HTMLInputElement>("name").value).toBe("Small graph");
    expect(field<HTMLTextAreaElement>("description").value).toBe(
      "Two node fixture",
    );
    expect(chips()).toEqual(["fixture"]);
    expect(field<HTMLInputElement>("version").value).toBe("1");
    finish();
  }));

  it("writes an edited name to the pipeline and the project title", fakeAsync(() => {
    const project = setup();

    type("name", "Renamed graph");

    expect(project.pipeline.name).toBe("Renamed graph");
    expect(project.title).toBe("Renamed graph");
    expect(markDirty).toHaveBeenCalledTimes(1);
    finish();
  }));

  it("writes an edited description and version to the pipeline", fakeAsync(() => {
    const project = setup();

    type("description", "Now with more nodes");
    type("version", "2");

    expect(project.pipeline.description).toBe("Now with more nodes");
    expect(project.pipeline.version).toBe(2);
    expect(markDirty).toHaveBeenCalledTimes(2);
    finish();
  }));

  it("adds a typed tag to the pipeline", fakeAsync(() => {
    const project = setup();

    addTag("beta");

    expect(project.pipeline.tags).toEqual(["fixture", "beta"]);
    expect(chips()).toEqual(["fixture", "beta"]);
    expect(markDirty).toHaveBeenCalledTimes(1);
    fixture.destroy();
    finish();
  }));

  it("keeps fields the tab does not show", fakeAsync(() => {
    const project = projectA();
    project.pipeline.thumbnail = "https://cdn.piper.test/thumb.png";
    project.pipeline.url = "https://cdn.piper.test/pipeline.yaml";
    setup(project);

    type("description", "Changed");

    expect(project.pipeline.thumbnail).toBe("https://cdn.piper.test/thumb.png");
    expect(project.pipeline.url).toBe("https://cdn.piper.test/pipeline.yaml");
    finish();
  }));

  it("does not save a name shorter than five characters", fakeAsync(() => {
    const project = setup();

    type("name", "Abc");

    expect(project.pipeline.name).toBe("Small graph");
    expect(project.title).toBe("Project A");
    expect(element.textContent).toContain("Use 5 to 160 characters");
    expect(markDirty).toHaveBeenCalledTimes(0);
    finish();
  }));

  it("does not save without a version", fakeAsync(() => {
    const project = setup();

    type("version", "");

    expect(project.pipeline.version).toBe(1);
    expect(element.textContent).toContain("Enter a version");
    expect(markDirty).toHaveBeenCalledTimes(0);
    finish();
  }));

  it("says when the last save failed because another project has the name", fakeAsync(() => {
    setup();
    const manager = TestBed.inject(ProjectManager);

    failSave(manager, {
      status: 409,
      statusText: "Conflict",
      body: "A project with this title already exists",
    });

    expect(
      element.querySelector("[data-testid=pipeline-name-taken]")?.textContent,
    ).toBe("A project with this title already exists");
    finish();
  }));

  it("says nothing about the name for other save failures", fakeAsync(() => {
    setup();
    const manager = TestBed.inject(ProjectManager);

    failSave(manager, revisionConflict());

    expect(
      element.querySelector("[data-testid=pipeline-name-taken]"),
    ).toBeNull();
    finish();
  }));
});
