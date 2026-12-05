import { provideHttpClient } from "@angular/common/http";
import { provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import { provideTaiga } from "@taiga-ui/core";
import { of } from "rxjs";
import { EditNodeEnvironmentComponent } from "src/app/edit-node-environment/edit-node-environment.component";
import { Languages } from "src/enums/languages";
import { NodeEnvironment } from "src/models/node";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { provideValidationErrors } from "src/providers/validation-errors";
import { ProjectManager } from "src/services/project.manager";
import { toPlain } from "src/utils/models";
import { projectA } from "../fixtures/models";
import { provideTestConfig } from "../helpers/config";
import {
  dialogButton,
  expectNativeSelectReadOnly,
  markedInvalid,
  openDialog,
  optionLabels,
  popupRoot,
  selectByLabel,
} from "../helpers/taiga";
import { bindRouteData } from "../helpers/component";

/**
 * The tab edits `node.environment` (name → `{ type, description? }`,
 * schemas/node.json `Environment`), which reaches the backend through the
 * regular project autosave.
 */
function setup(environment?: Record<string, Partial<NodeEnvironment>>) {
  expectNativeSelectReadOnly();
  const project = projectA();
  const node = project.pipeline.nodes.get("node_one");
  if (environment) {
    node.environment = new Map(
      Object.entries(environment).map(([name, v]) => [
        name,
        new NodeEnvironment(v),
      ]),
    );
  }
  TestBed.configureTestingModule({
    errorOnUnknownProperties: false,
    imports: [ReactiveFormsModule, EditNodeEnvironmentComponent],
    providers: [
      provideTaiga(),
      provideTestConfig(),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideValidationErrors(),
      { provide: CURRENT_LANGUAGE, useValue: Languages.en },
      {
        provide: ActivatedRoute,
        useValue: { data: of({ project, node: { id: "node_one", node } }) },
      },
    ],
  });
  const manager = TestBed.inject(ProjectManager);
  manager.project = project;
  const fixture = TestBed.createComponent(EditNodeEnvironmentComponent);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;
  const rows = () => Array.from(element.querySelectorAll("tr.variable"));
  return {
    fixture,
    element,
    node,
    manager,
    rows,
    type: (row: number, field: string, value: string) => {
      const input = rows()[row].querySelector<HTMLInputElement>(
        `input.${field}`,
      );
      input.value = value;
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("blur"));
      fixture.detectChanges();
    },
    click: async (selector: string) => {
      element.querySelector<HTMLButtonElement>(selector).click();
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
    },
  };
}

function environmentOf(page: ReturnType<typeof setup>) {
  return toPlain(page.node).environment;
}

describe("EditNodeEnvironmentComponent", () => {
  it("lists the node's variables with their types", async () => {
    vi.useFakeTimers();
    const page = setup({
      OPENAI_KEY: { type: "string", description: "API key" },
      RETRIES: { type: "number" },
    });

    const names = page
      .rows()
      .map((row) => row.querySelector<HTMLInputElement>("input.name").value);

    expect(names).toEqual(["OPENAI_KEY", "RETRIES"]);
    expect(optionLabels(page.rows()[1].querySelector("select"))).toEqual([
      "string",
      "number",
      "boolean",
    ]);
  });

  it("adds a variable to the node once it has a name", async () => {
    vi.useFakeTimers();
    const page = setup();
    const empty = page.element.querySelector(".empty") !== null;

    await page.click("button.add");
    page.type(0, "name", "VERBOSE");
    selectByLabel(page.rows()[0].querySelector("select"), "boolean");
    page.fixture.detectChanges();

    expect(empty).toBe(true);
    expect(environmentOf(page)).toEqual({ VERBOSE: { type: "boolean" } });
    expect(page.manager.status()).toBe("dirty");
  });

  it("refuses a duplicate name and keeps the last valid variables", async () => {
    vi.useFakeTimers();
    const page = setup({ MODEL: { type: "string" } });

    await page.click("button.add");
    page.type(1, "name", "MODEL");

    expect(markedInvalid(page.rows()[1].querySelector("input.name"))).toBe(
      true,
    );
    expect(page.element.querySelector("p.error").textContent.trim()).toBe(
      "Every variable needs a name of its own.",
    );
    expect(environmentOf(page)).toEqual({ MODEL: { type: "string" } });
  });

  it("refuses a name of spaces only", async () => {
    vi.useFakeTimers();
    const page = setup({ MODEL: { type: "string" } });

    await page.click("button.add");
    page.type(1, "name", "   ");

    expect(markedInvalid(page.rows()[1].querySelector("input.name"))).toBe(
      true,
    );
    expect(environmentOf(page)).toEqual({ MODEL: { type: "string" } });
  });

  it("removes a new row without asking", async () => {
    vi.useFakeTimers();
    const page = setup({ MODEL: { type: "string" } });

    await page.click("button.add");
    await page.click("tr.variable:nth-child(2) button.remove");

    expect(page.rows().length).toBe(1);
    expect(document.querySelector("tui-dialog")).toBeNull();
  });

  it("asks before removing a saved variable and drops an empty environment", async () => {
    vi.useFakeTimers();
    const page = setup({ MODEL: { type: "string", description: "Model" } });
    const root = popupRoot();

    await page.click("button.remove");
    root.detectChanges();
    const question = openDialog().textContent;
    const kept = page.rows().length;
    dialogButton("Remove").click();
    page.fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    page.fixture.detectChanges();

    expect(question).toContain("Remove variable «MODEL»?");
    expect(kept).toBe(1);
    expect(page.rows()).toEqual([]);
    expect(page.node.environment).toBeUndefined();
  });

  it("keeps a saved variable when the removal is cancelled", async () => {
    vi.useFakeTimers();
    const page = setup({ MODEL: { type: "string" } });
    const root = popupRoot();

    await page.click("button.remove");
    root.detectChanges();
    dialogButton("Cancel").click();
    page.fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(0);

    expect(page.rows().length).toBe(1);
    expect(environmentOf(page)).toEqual({ MODEL: { type: "string" } });
  });
});
