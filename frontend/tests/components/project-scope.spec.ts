import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideTaiga } from "@taiga-ui/core";
import { ProjectScopeComponent } from "src/app/project-scope/project-scope.component";
import { DeployConfig } from "src/models/deploy-config";
import { Project } from "src/models/project";
import { ProjectScope } from "src/models/project-scope";
import { provideValidationErrors } from "src/providers/validation-errors";
import { projectA } from "../fixtures/models";
import { expectConsoleError } from "../helpers/console";
import { PROJECT_A_ID, userPlain } from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { fieldError } from "../helpers/taiga";

/**
 * Wire contract: POST /api/projects/:_id/scope with `{ scope }`, a Scope or
 * null to clear it, answers `{ scope }` as saved
 * (backend/api/projects/set-project-scope.ts, ADR 0034). The id follows
 * backend/models/project-scope.ts: 5–40 lowercase letters, digits and «_»,
 * with a whole limit of at least 1. Another Project's id answers 409 `This
 * scope ID is used by another Project` (ADR 0033).
 */
const UI_DELAY = 250;
const SCOPE_URL = `/api/projects/${PROJECT_A_ID}/scope`;

describe("ProjectScopeComponent", () => {
  let fixture: ComponentFixture<ProjectScopeComponent>;
  let controller: HttpTestingController;
  let element: HTMLElement;

  function setup({
    project = projectA(),
    editable = true,
  }: { project?: Project; editable?: boolean } = {}) {
    seedAuthorization(userPlain("owner"));
    TestBed.configureTestingModule({
      imports: [ProjectScopeComponent],
      providers: [
        provideTaiga(),
        provideValidationErrors(),
        provideTestConfig(),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    controller = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ProjectScopeComponent);
    fixture.componentRef.setInput("project", project);
    fixture.componentRef.setInput("editable", editable);
    element = fixture.nativeElement;
    fixture.detectChanges();
    return project;
  }

  function scoped(scope: Partial<ProjectScope>) {
    const project = projectA();
    project.scope = new ProjectScope(scope);
    return project;
  }

  function input(id: string): HTMLInputElement {
    return element.querySelector(`#${id}`);
  }

  /** Types into a text field and leaves it, as a user would. */
  function type(id: string, text: string) {
    const field = input(id);
    field.value = text;
    field.dispatchEvent(new Event("input"));
    field.dispatchEvent(new Event("blur"));
    fixture.detectChanges();
  }

  function saveButton(): HTMLButtonElement | null {
    return element.querySelector("[data-testid=project-scope-save]");
  }

  /** Submits the form: the fixture is not in the document, so a click won't. */
  function submit() {
    element.querySelector("form").dispatchEvent(new Event("submit"));
    fixture.detectChanges();
  }

  function errors(): string[] {
    return Array.from(element.querySelectorAll("tui-error"))
      .map(fieldError)
      .filter(Boolean);
  }

  afterEach(() => controller.verify());

  it("shows the Project's scope and saves only once it changed", () => {
    setup({ project: scoped({ id: "shared_scope", maxConcurrent: 5 }) });

    const shown = input("project-scope-id").value;
    const unchanged = saveButton().disabled;
    type("project-scope-id", "other_scope");

    expect(shown).toBe("shared_scope");
    expect(unchanged).toBe(true);
    expect(saveButton().disabled).toBe(false);
  });

  it("saves a scope on its own and keeps it as the Project's", async () => {
    vi.useFakeTimers();
    const project = setup();
    type("project-scope-id", "shared_scope");
    fixture.componentInstance.form.controls.maxConcurrent.setValue(3);
    fixture.componentInstance.form.markAsDirty();
    fixture.detectChanges();

    submit();
    const request = controller.expectOne(SCOPE_URL);
    request.flush({ scope: { id: "shared_scope", maxConcurrent: 3 } });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(request.request.method).toBe("POST");
    expect(request.request.body).toEqual({
      scope: { id: "shared_scope", maxConcurrent: 3 },
    });
    expect(project.scope).toEqual(
      new ProjectScope({ id: "shared_scope", maxConcurrent: 3 }),
    );
    expect(saveButton().disabled).toBe(true);
  });

  it("clears the scope with both fields empty", async () => {
    vi.useFakeTimers();
    const project = setup({
      project: scoped({ id: "shared_scope", maxConcurrent: 5 }),
    });
    type("project-scope-id", "");
    type("project-scope-max", "");

    submit();
    const request = controller.expectOne(SCOPE_URL);
    request.flush({ scope: null });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.body).toEqual({ scope: null });
    expect(project.scope).toBeUndefined();
  });

  it("asks for a whole limit of at least 1 once an ID is set", () => {
    setup();
    type("project-scope-id", "shared_scope");
    type("project-scope-max", "0");

    submit();

    expect(errors()).toContain("Enter a whole limit of at least 1.");
    expect(saveButton().disabled).toBe(true);
    controller.expectNone(SCOPE_URL);
  });

  it("asks for an ID instead of dropping a limit without one (#1092)", () => {
    setup();
    type("project-scope-max", "20");

    submit();

    expect(errors()).toEqual([
      "Enter an ID for the scope, or clear the limit too.",
    ]);
    expect(input("project-scope-max").value).toBe("20");
    expect(saveButton().disabled).toBe(true);
    controller.expectNone(SCOPE_URL);
  });

  it("asks to clear the limit too when only the ID of a saved scope is cleared", () => {
    setup({ project: scoped({ id: "shared_scope", maxConcurrent: 5 }) });

    type("project-scope-id", "");

    expect(errors()).toEqual([
      "Enter an ID for the scope, or clear the limit too.",
    ]);
    expect(saveButton().disabled).toBe(true);
  });

  it("suggests an ID from the Deploy slug as a placeholder only", () => {
    const project = projectA();
    project.pipeline.deploy = new DeployConfig({ slug: "duo-v2" });
    setup({ project });

    expect(input("project-scope-id").placeholder).toBe("duo_v2");
    expect(input("project-scope-id").value).toBe("");
  });

  it("suggests no ID once a scope is saved", () => {
    const project = scoped({ id: "shared_scope", maxConcurrent: 5 });
    project.pipeline.deploy = new DeployConfig({ slug: "duo-v2" });
    setup({ project });

    expect(input("project-scope-id").placeholder.trim()).toBe("");
  });

  it("shows another Project's scope ID on its field instead of a dialog (ADR 0033)", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 409");
    setup();
    type("project-scope-id", "shared_scope");
    fixture.componentInstance.form.controls.maxConcurrent.setValue(3);

    submit();
    controller
      .expectOne(SCOPE_URL)
      .flush("This scope ID is used by another Project", {
        status: 409,
        statusText: "Conflict",
      });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
    const shown = errors();
    const dialog = fixture.componentInstance.error();
    type("project-scope-id", "own_scope");

    expect(shown).toContain(
      "This scope ID is used by another project: choose another one.",
    );
    expect(dialog).toBeNull();
    expect(errors()).not.toContain(
      "This scope ID is used by another project: choose another one.",
    );
  });

  it("leaves a scope ID edited during the save unmarked by its 409", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 409");
    setup();
    type("project-scope-id", "shared_scope");
    fixture.componentInstance.form.controls.maxConcurrent.setValue(3);

    submit();
    type("project-scope-id", "own_scope");
    controller
      .expectOne(SCOPE_URL)
      .flush("This scope ID is used by another Project", {
        status: 409,
        statusText: "Conflict",
      });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(fixture.componentInstance.form.controls.id.hasError("taken")).toBe(
      false,
    );
    expect(fixture.componentInstance.error()).toBeNull();
  });

  it("explains an ID the backend would refuse", () => {
    setup();

    type("project-scope-id", "shared-scope");

    expect(errors()).toContain(
      "5–40 characters: lowercase letters, digits and «_».",
    );
  });

  it("shows the scope read-only without a save when not editable", () => {
    setup({
      project: scoped({ id: "shared_scope", maxConcurrent: 5 }),
      editable: false,
    });

    expect(input("project-scope-id").disabled).toBe(true);
    expect(input("project-scope-max").disabled).toBe(true);
    expect(saveButton()).toBeNull();
  });

  it.each([true, false])(
    "says a Project without a scope has none (editable: %s)",
    (editable) => {
      setup({ editable });

      expect(
        element.querySelector("[data-testid=project-scope-none]")?.textContent,
      ).toContain("no scope");
    },
  );

  it("doesn't say a Project with a scope has none", () => {
    setup({ project: scoped({ id: "shared_scope", maxConcurrent: 5 }) });

    expect(
      element.querySelector("[data-testid=project-scope-none]"),
    ).toBeNull();
  });
});
