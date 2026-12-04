import { CommonModule } from "@angular/common";
import { fakeAsync, flushMicrotasks, TestBed } from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute, provideRouter, RouterLink } from "@angular/router";
import { provideTaiga } from "@taiga-ui/core";
import { of } from "rxjs";
import { EditNodeDesignComponent } from "src/app/edit-node-design/edit-node-design.component";
import { SharedModule } from "src/app/shared.module";
import { TaigaFormsModule } from "src/app/taiga-forms.module";
import { Languages } from "src/enums/languages";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { provideValidationErrors } from "src/providers/validation-errors";
import { ProjectManager } from "src/services/project.manager";
import { toPlain } from "src/utils/models";
import { projectWith } from "../fixtures/models";
import { smallGraphPipeline } from "../fixtures/plain";
import { provideTestConfig } from "../helpers/config";
import { finish } from "../helpers/editor";
import {
  dialogButton,
  expectNativeSelectReadOnly,
  markedInvalid,
  openDialog,
  popupRoot,
  selectByLabel,
} from "../helpers/taiga";
import { useZonelessChangeDetection } from "../helpers/zoneless";

/**
 * The Design tab edits the node's own fields and, compactly, its inputs and
 * outputs (key, type, title, required, featured, order). Every other socket
 * property is kept as it was. Changes reach the backend through the regular
 * project autosave. In the small graph, `node_one.prompt` takes one flow and
 * `node_one.text` starts one.
 */
function setup() {
  expectNativeSelectReadOnly();
  const project = projectWith(smallGraphPipeline());
  const node = project.pipeline.nodes.get("node_one");
  TestBed.configureTestingModule({
    errorOnUnknownProperties: false,
    declarations: [EditNodeDesignComponent],
    imports: [
      CommonModule,
      ReactiveFormsModule,
      RouterLink,
      SharedModule,
      TaigaFormsModule,
    ],
    providers: [
      provideTaiga(),
      provideTestConfig(),
      provideValidationErrors(),
      provideRouter([]),
      { provide: CURRENT_LANGUAGE, useValue: Languages.en },
      {
        provide: ActivatedRoute,
        useValue: { data: of({ project, node: { id: "node_one", node } }) },
      },
    ],
  });
  const manager = TestBed.inject(ProjectManager);
  manager.project = project;
  const fixture = TestBed.createComponent(EditNodeDesignComponent);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  const rows = (kind: string) =>
    Array.from(
      element.querySelectorAll(`section[data-kind=${kind}] tr.socket`),
    );
  const detect = () => {
    fixture.detectChanges();
    flushMicrotasks();
    fixture.detectChanges();
  };
  return {
    fixture,
    element,
    node,
    manager,
    rows,
    keys: (kind: string) =>
      rows(kind).map(
        (row) =>
          row.querySelector("code.key")?.textContent.trim() ??
          row.querySelector<HTMLInputElement>("input.key").value,
      ),
    type: (input: HTMLInputElement, value: string) => {
      input.value = value;
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("blur"));
      fixture.detectChanges();
    },
    click: (button: Element) => {
      (button as HTMLButtonElement).click();
      detect();
    },
    detect,
  };
}

function inputsOf(page: ReturnType<typeof setup>) {
  return toPlain(page.node).inputs;
}

describe("EditNodeDesignComponent", () => {
  useZonelessChangeDetection();

  it("shows the node's fields and sockets in canvas order", fakeAsync(() => {
    const page = setup();

    const id = page.element.querySelector<HTMLInputElement>("#node-id");

    expect(
      page.element.querySelector<HTMLInputElement>("#node-title").value,
    ).toBe("Generate text");
    expect(id.value).toBe("node_one");
    expect(id.readOnly).toBe(true);
    expect(page.keys("inputs")).toEqual(["prompt", "temperature"]);
    expect(page.keys("outputs")).toEqual(["text"]);
    finish();
  }));

  it("keeps the settings it doesn't show when a socket changes", fakeAsync(() => {
    const page = setup();

    page.type(
      page.rows("inputs")[1].querySelector<HTMLInputElement>("input.title"),
      "Heat",
    );
    page.click(page.rows("inputs")[1].querySelector("input.required"));

    expect(inputsOf(page)["temperature"]).toEqual({
      order: 2,
      title: "Heat",
      type: "float",
      default: 0.5,
      required: true,
    });
    expect(page.manager.status.value).toBe("dirty");
    finish();
  }));

  it("adds an input once it has a key and a title", fakeAsync(() => {
    const page = setup();

    page.click(page.element.querySelector("section[data-kind=inputs] .add"));
    const row = page.rows("inputs")[2];
    page.type(row.querySelector<HTMLInputElement>("input.key"), "2bad");
    const refused = markedInvalid(row.querySelector("input.key"));
    page.type(row.querySelector<HTMLInputElement>("input.key"), "seed");
    page.type(row.querySelector<HTMLInputElement>("input.title"), "Seed");
    selectByLabel(row.querySelector("select"), "integer");
    page.fixture.detectChanges();

    expect(refused).toBe(true);
    expect(Object.keys(inputsOf(page))).toEqual([
      "prompt",
      "temperature",
      "seed",
    ]);
    expect(inputsOf(page)["seed"]).toEqual({ title: "Seed", type: "integer" });
    finish();
  }));

  it("renumbers the order when a socket moves", fakeAsync(() => {
    const page = setup();

    page.click(page.rows("inputs")[1].querySelector("button.up"));

    expect(page.keys("inputs")).toEqual(["temperature", "prompt"]);
    expect(inputsOf(page)["temperature"].order).toBe(1);
    expect(inputsOf(page)["prompt"].order).toBe(2);
    finish();
  }));

  it("removes a new input without asking", fakeAsync(() => {
    const page = setup();

    page.click(page.element.querySelector("section[data-kind=inputs] .add"));
    page.click(page.rows("inputs")[2].querySelector("button.remove"));

    expect(page.keys("inputs")).toEqual(["prompt", "temperature"]);
    expect(document.querySelector("tui-dialog")).toBeNull();
    finish();
  }));

  it("asks before removing a saved input and keeps it on cancel", fakeAsync(() => {
    const page = setup();
    const root = popupRoot();

    page.click(page.rows("inputs")[1].querySelector("button.remove"));
    root.detectChanges();
    const question = openDialog().textContent;
    dialogButton("Cancel").click();
    page.detect();

    expect(question).toContain("Remove input «Temperature»?");
    expect(question).not.toContain("wires");
    expect(Object.keys(inputsOf(page))).toEqual(["prompt", "temperature"]);
    finish();
  }));

  it("asks before removing a wired input", fakeAsync(() => {
    const page = setup();
    const root = popupRoot();

    page.click(page.rows("inputs")[0].querySelector("button.remove"));
    root.detectChanges();
    const question = openDialog().textContent;
    const kept = Object.keys(inputsOf(page));
    dialogButton("Remove").click();
    page.detect();

    expect(question).toContain(
      "Remove input «Prompt»? Its 1 wires are removed too.",
    );
    expect(kept).toEqual(["prompt", "temperature"]);
    expect(Object.keys(inputsOf(page))).toEqual(["temperature"]);
    finish();
  }));
});
