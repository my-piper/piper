import { TestBed } from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import { EditNodeYamlComponent } from "src/app/edit-node-yaml/edit-node-yaml.component";
import { ProjectManager } from "src/services/project.manager";
import { toPlain } from "src/utils/models";
import * as YAML from "yaml";
import { projectWith } from "../fixtures/models";
import { smallGraphPipeline } from "../fixtures/plain";
import { bindRouteData } from "../helpers/component";
import { provideTestConfig } from "../helpers/config";
import { stubMonacoEditor, typeInto } from "../helpers/editor-stubs";

/**
 * The YAML tab shows one node as YAML and replaces the node with what is
 * typed, keeping the object the pipeline holds (#925). An edit marks the
 * project dirty, which schedules the autosave: fake timers keep that save from
 * firing after the test.
 */
function setup() {
  stubMonacoEditor();
  const project = projectWith(smallGraphPipeline());
  const node = project.pipeline.nodes.get("node_one");
  node.description = "Writes a text";
  TestBed.configureTestingModule({
    imports: [ReactiveFormsModule, EditNodeYamlComponent],
    providers: [
      provideTestConfig(),
      {
        provide: ActivatedRoute,
        useValue: { data: of({ project, node: { id: "node_one", node } }) },
      },
    ],
  });
  const manager = TestBed.inject(ProjectManager);
  manager.project = project;
  const fixture = TestBed.createComponent(EditNodeYamlComponent);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  const editor = (fixture.nativeElement as HTMLElement).querySelector(
    "textarea.monaco-stub",
  ) as HTMLTextAreaElement;
  return { fixture, project, node, manager, editor };
}

describe("EditNodeYamlComponent", () => {
  it("removes a key deleted from the YAML, keeping the same node", () => {
    vi.useFakeTimers();
    const page = setup();
    const plain = YAML.parse(page.editor.value);
    delete plain.description;

    typeInto(page.editor, YAML.stringify({ ...plain, title: "Write text" }));
    page.fixture.detectChanges();

    expect(page.project.pipeline.nodes.get("node_one")).toBe(page.node);
    expect(page.node.title).toBe("Write text");
    expect("description" in toPlain(page.node)).toBe(false);
    expect(page.node.inputs.get("prompt").title).toBe("Prompt");
    expect(page.manager.status()).toBe("dirty");
  });

  it("leaves the node as it is while the YAML is not an object", () => {
    vi.useFakeTimers();
    const page = setup();
    const before = toPlain(page.node);

    typeInto(page.editor, "");
    page.fixture.detectChanges();

    expect(toPlain(page.node)).toEqual(before);
  });
});
