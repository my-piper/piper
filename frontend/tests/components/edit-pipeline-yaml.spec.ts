import { provideTaiga, TuiRoot } from "@taiga-ui/core";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { openDialog, popupRoot } from "../helpers/taiga";
import { TuiTabs } from "@taiga-ui/kit";
import { provideHttpClient } from "@angular/common/http";
import { provideHttpClientTesting } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import { By } from "@angular/platform-browser";
import { ActivatedRoute, provideRouter } from "@angular/router";
import { cloneDeep } from "lodash";
import { patch } from "jsondiffpatch/with-text-diffs";
import { of } from "rxjs";
import { EditPipelineYamlComponent } from "src/app/edit-pipeline-yaml/edit-pipeline-yaml.component";
import { SubmitButtonDirective } from "src/directives/submit-button.directive";
import { Node } from "src/models/node";
import { Project, ProjectAccess } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { toInstance, toPlain } from "src/utils/models";
import * as YAML from "yaml";
import { projectA } from "../fixtures/models";
import { patchResponsePlain, viewerAccessPlain } from "../fixtures/plain";
import { provideTestConfig } from "../helpers/config";
import {
  MonacoEditorStubComponent,
  stubMonacoEditor,
  typeInto,
} from "../helpers/editor-stubs";
import {
  AUTOSAVE_DELAY,
  expectPatch,
  UI_DELAY,
} from "../helpers/project-manager";
import { HttpTestingController } from "@angular/common/http/testing";
import { bindRouteData } from "../helpers/component";

describe("EditPipelineYamlComponent", () => {
  let project: Project;
  let fixture: ComponentFixture<EditPipelineYamlComponent>;
  let manager: ProjectManager;
  let element: HTMLElement;
  let root: ComponentFixture<TuiRoot>;

  function editor(): HTMLTextAreaElement {
    return element.querySelector("textarea.monaco-stub");
  }

  function save() {
    (element.querySelector("footer button") as HTMLButtonElement).click();
    fixture.detectChanges();
    root.detectChanges();
  }

  beforeEach(() => {
    project = projectA();
    stubMonacoEditor();
    TestBed.configureTestingModule({
      imports: [
        ReactiveFormsModule,
        ...TuiTabs,
        ErrorDialogComponent,
        EditPipelineYamlComponent,
        SubmitButtonDirective,
      ],
      providers: [
        // Taiga's event plugins: tabs activate through `tui-tab-activate.stop`
        provideTaiga(),
        provideTestConfig(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { data: of({ project }) } },
      ],
    });
    manager = TestBed.inject(ProjectManager);
    manager.project = project;
    fixture = TestBed.createComponent(EditPipelineYamlComponent);
    bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
    element = fixture.nativeElement;
    fixture.detectChanges();
    root = popupRoot();
  });

  it("loads the current pipeline as YAML", () => {
    const parsed = YAML.parse(editor().value);

    expect(editor().dataset["language"]).toBe("yaml");
    expect(parsed).toEqual(toPlain(project.pipeline));
  });

  it("hides Save from a viewer of the project's Team", () => {
    const member = !!element.querySelector("footer button");
    const viewed = projectA();
    viewed.access = toInstance(viewerAccessPlain(), ProjectAccess);

    fixture.componentRef.setInput("project", viewed);
    fixture.detectChanges();

    expect(member).toBe(true);
    expect(element.querySelector("footer button")).toBeNull();
  });

  it("switches between the pipeline, launch request and environment editors", () => {
    const tab = (label: string) =>
      Array.from(element.querySelectorAll<HTMLElement>("a, button")).find(
        (t) => t.textContent.trim() === label,
      );

    tab("Launch request").click();
    fixture.detectChanges();

    expect(editor().dataset["language"]).toBe("json");
    expect(JSON.parse(editor().value)).toEqual(toPlain(project.launchRequest));

    tab("Environment").click();
    fixture.detectChanges();

    expect(JSON.parse(editor().value)).toEqual({
      variables: { API_URL: "http://dummy.piper.test", RETRIES: 0 },
    });

    tab("Pipeline").click();
    fixture.detectChanges();

    expect(editor().dataset["language"]).toBe("yaml");
  });

  it("loads launch request and environment as JSON", () => {
    const { launchRequest, environment } =
      fixture.componentInstance.form.getRawValue();

    expect(JSON.parse(launchRequest)).toEqual(toPlain(project.launchRequest));
    expect(JSON.parse(environment)).toEqual({
      variables: { API_URL: "http://dummy.piper.test", RETRIES: 0 },
    });
  });

  it("applies a valid YAML edit to the project and saves it as a patch", async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    const baseline = cloneDeep(toPlain(project.pipeline));
    const plain = YAML.parse(editor().value);
    plain.nodes.node_one.title = "Renamed";
    plain.nodes.node_two.inputs.count.default = 0;

    typeInto(editor(), YAML.stringify(plain));
    save();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    const request = expectPatch(controller, "project_aaaa", "rev_a_1");
    const body = request.request.body as {
      pipeline: object;
    };
    request.flush(patchResponsePlain("rev_a_2"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(project.pipeline.nodes.get("node_one")).toBeInstanceOf(Node);
    expect(project.pipeline.nodes.get("node_one").title).toBe("Renamed");
    expect(
      project.pipeline.nodes.get("node_two").inputs.get("count").default,
    ).toBe(0);
    expect(patch(baseline, body.pipeline as never)).toEqual(
      toPlain(project.pipeline),
    );
    expect(project.revision).toBe("rev_a_2");
    controller.verify();
  });

  it("keeps the Flows of a pasted pipeline that never marks inputs featured", async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    const baseline = cloneDeep(toPlain(project.pipeline));
    const plain = YAML.parse(editor().value);
    delete plain.nodes.node_one.inputs.prompt.featured;
    delete plain.nodes.node_two.inputs.text.featured;
    plain.nodes.node_one.title = "Renamed";

    typeInto(editor(), YAML.stringify(plain));
    save();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    const request = expectPatch(controller, "project_aaaa", "rev_a_1");
    const body = request.request.body as { pipeline: object };
    request.flush(patchResponsePlain("rev_a_2"));
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    const saved = patch(baseline, body.pipeline as never) as {
      flows: object;
      inputs: { topic: { flows: object } };
    };
    expect(Object.keys(saved.flows)).toEqual(["one_to_two"]);
    expect(Object.keys(saved.inputs.topic.flows)).toEqual(["topic_to_prompt"]);
    controller.verify();
  });

  it("reports typed text as unsaved until it is saved", async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    const loaded = fixture.componentInstance.unsaved;
    const plain = YAML.parse(editor().value);
    plain.nodes.node_one.title = "Renamed";

    typeInto(editor(), YAML.stringify(plain));
    const typed = fixture.componentInstance.unsaved;
    save();
    const saved = fixture.componentInstance.unsaved;
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    expectPatch(controller, "project_aaaa", "rev_a_1").flush(
      patchResponsePlain("rev_a_2"),
    );
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(loaded).toBe(false);
    expect(typed).toBe(true);
    expect(saved).toBe(false);
  });

  it("turns Save off while the editor is empty, as Monaco reports it", () => {
    const save = () =>
      element.querySelector<HTMLButtonElement>("footer button");
    const stub = fixture.debugElement.query(
      By.directive(MonacoEditorStubComponent),
    ).componentInstance as MonacoEditorStubComponent;

    // Monaco changes its text outside a template event
    stub.type("");
    fixture.detectChanges();
    const emptied = save().disabled;
    stub.type("name: Typed");
    fixture.detectChanges();

    expect(emptied).toBe(true);
    expect(save().disabled).toBe(false);
  });

  it("asks the browser to confirm leaving with unsaved text only", () => {
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const before = unload();

    typeInto(editor(), "name: Typed but not saved");

    expect(before).toBe(false);
    expect(unload()).toBe(true);
  });

  it("shows the pipeline as saved after Save, without what saving dropped", async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    const plain = YAML.parse(editor().value);
    plain.inputs.topic.flows = {};
    plain.nodes.node_one.title = "Renamed";

    typeInto(editor(), YAML.stringify(plain));
    save();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    expectPatch(controller, "project_aaaa", "rev_a_1").flush(
      patchResponsePlain("rev_a_2"),
    );
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
    const shown = YAML.parse(editor().value);

    expect(shown.inputs?.topic).toBeUndefined();
    expect(shown.nodes.node_one.title).toBe("Renamed");
    expect(fixture.componentInstance.unsaved).toBe(false);
  });

  it("keeps text typed after Save while the project updates", async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    const plain = YAML.parse(editor().value);
    plain.nodes.node_one.title = "Saved";
    typeInto(editor(), YAML.stringify(plain));
    save();
    plain.nodes.node_one.title = "Typed after Save";
    const typed = YAML.stringify(plain);

    typeInto(editor(), typed);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    expectPatch(controller, "project_aaaa", "rev_a_1").flush(
      patchResponsePlain("rev_a_2"),
    );
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(editor().value).toBe(typed);
    expect(fixture.componentInstance.unsaved).toBe(true);
  });

  it("keeps the graph and shows an error for invalid YAML syntax", async () => {
    vi.useFakeTimers();
    const pipeline = project.pipeline;
    const before = toPlain(pipeline);

    typeInto(editor(), "nodes: [unclosed");
    save();

    expect(project.pipeline).toBe(pipeline);
    expect(toPlain(project.pipeline)).toEqual(before);
    expect(manager.status()).toBeNull();
    expect(openDialog()).not.toBeNull();
  });

  it("rejects YAML that violates the pipeline schema without a partial update", async () => {
    vi.useFakeTimers();
    const before = toPlain(project.pipeline);
    const plain = YAML.parse(editor().value);
    delete plain.nodes.node_one.title;

    typeInto(editor(), YAML.stringify(plain));
    save();

    expect(toPlain(project.pipeline)).toEqual(before);
    expect(project.title).toBe("Project A");
    expect(manager.status()).toBeNull();
    expect(openDialog().textContent).toContain("title");
  });

  it("treats Piper v1's secret placeholder in a pasted environment as no value", async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    project.environment.variables.set("API_KEY", "[encrypted]");
    fixture.componentInstance.form.patchValue({
      environment: JSON.stringify({
        variables: {
          API_KEY: "[hidden]",
          NEW_KEY: "[hidden]",
          API_URL: "http://dummy.piper.test",
        },
      }),
    });

    save();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    expectPatch(controller, "project_aaaa", "rev_a_1").flush(
      patchResponsePlain("rev_a_2"),
    );
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(Object.fromEntries(project.environment.variables)).toEqual({
      API_KEY: "[encrypted]",
      API_URL: "http://dummy.piper.test",
    });
    controller.verify();
  });

  it("renames the ArtWorks Variables of a pasted Piper v1 environment", async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    project.environment.variables.set("OPEN_PAAS_PASSWORD", "[encrypted]");
    fixture.componentInstance.form.patchValue({
      environment: JSON.stringify({
        variables: {
          OPEN_PAAS_USER: "artist",
          OPEN_PAAS_PASSWORD: "[hidden]",
          PAAS_BASE_URL: "http://dummy.piper.test",
        },
      }),
    });

    save();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    expectPatch(controller, "project_aaaa", "rev_a_1").flush(
      patchResponsePlain("rev_a_2"),
    );
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(Object.fromEntries(project.environment.variables)).toEqual({
      ARTWORKS_USER: "artist",
      ARTWORKS_PASSWORD: "[encrypted]",
      ARTWORKS_URL: "http://dummy.piper.test",
    });
    controller.verify();
  });

  it("keeps a secret under its current name when its v1 namesake is shown back", async () => {
    vi.useFakeTimers();
    const controller = TestBed.inject(HttpTestingController);
    project.environment.variables.set("OPEN_PAAS_PASSWORD", "shown");
    project.environment.variables.set("ARTWORKS_PASSWORD", "[encrypted]");
    project.environment.visible = ["OPEN_PAAS_PASSWORD"];
    fixture.componentInstance.form.patchValue({
      environment: JSON.stringify({
        variables: {
          OPEN_PAAS_PASSWORD: "shown",
          ARTWORKS_PASSWORD: "[encrypted]",
        },
        visible: ["OPEN_PAAS_PASSWORD"],
      }),
    });

    save();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY);
    expectPatch(controller, "project_aaaa", "rev_a_1").flush(
      patchResponsePlain("rev_a_2"),
    );
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(Object.fromEntries(project.environment.variables)).toEqual({
      ARTWORKS_PASSWORD: "[encrypted]",
    });
    expect(project.environment.visible).toEqual([]);
    controller.verify();
  });

  for (const [name, value] of [
    ["a null launch request", { launchRequest: "null" }],
    ["a launch request array", { launchRequest: "[]" }],
    [
      "launch request nodes that aren't objects",
      { launchRequest: '{ "nodes": { "node_one": 1 } }' },
    ],
    ["a null environment", { environment: "null" }],
    [
      "environment variables that aren't an object",
      { environment: '{ "variables": [] }' },
    ],
  ] as const) {
    it(`rejects ${name} without touching the project`, async () => {
      vi.useFakeTimers();
      const before = toPlain(project);
      fixture.componentInstance.form.patchValue(value);

      save();

      expect(toPlain(project)).toEqual(before);
      expect(openDialog()).not.toBeNull();
    });
  }

  it("rejects invalid launch request JSON without touching the pipeline", async () => {
    vi.useFakeTimers();
    const before = toPlain(project);
    fixture.componentInstance.form.patchValue({ launchRequest: "{ nope" });

    save();

    expect(toPlain(project)).toEqual(before);
    expect(openDialog()).not.toBeNull();
  });
});
