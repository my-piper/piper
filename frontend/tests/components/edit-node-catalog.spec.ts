import { provideHttpClient, withXhr } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
} from "@angular/common/http/testing";
import {
  fakeAsync,
  flushMicrotasks,
  TestBed,
  tick,
} from "@angular/core/testing";
import { ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import { provideTaiga } from "@taiga-ui/core";
import { of } from "rxjs";
import { EditNodeCatalogComponent } from "src/app/edit-node-catalog/edit-node-catalog.component";
import { TaigaFormsModule } from "src/app/taiga-forms.module";
import { Languages } from "src/enums/languages";
import { NodeCatalog } from "src/models/node";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { ProjectManager } from "src/services/project.manager";
import { provideValidationErrors } from "src/providers/validation-errors";
import { SharedModule } from "src/app/shared.module";
import { toInstance } from "src/utils/models";
import { projectA } from "../fixtures/models";
import { userPlain } from "../fixtures/plain";
import { provideTestConfig, seedAuthorization } from "../helpers/config";
import { finish } from "../helpers/editor";
import { dialogButton, openDialog, popupRoot } from "../helpers/taiga";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { useZonelessChangeDetection } from "../helpers/zoneless";

/** POST /api/nodes publishes a node to the catalog (backend/api/nodes). */
const UI_DELAY = 250;

function setup(catalog?: object) {
  seedAuthorization(userPlain("engineer"));
  const project = projectA();
  const node = project.pipeline.nodes.get("node_one");
  if (catalog) {
    node.catalog = toInstance(catalog, NodeCatalog);
  }
  TestBed.configureTestingModule({
    declarations: [EditNodeCatalogComponent],
    imports: [
      ReactiveFormsModule,
      SharedModule,
      TaigaFormsModule,
      ErrorDialogComponent,
    ],
    providers: [
      provideTaiga(),
      provideValidationErrors(),
      provideTestConfig(),
      provideHttpClient(withXhr()),
      provideHttpClientTesting(),
      { provide: CURRENT_LANGUAGE, useValue: Languages.en },
      {
        provide: ActivatedRoute,
        useValue: { data: of({ project, node: { id: "node_one", node } }) },
      },
    ],
  });
  const manager = TestBed.inject(ProjectManager);
  manager.project = project;
  const controller = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(EditNodeCatalogComponent);
  const element: HTMLElement = fixture.nativeElement;
  fixture.detectChanges();
  flushMicrotasks();
  fixture.detectChanges();
  const button = (label: string) =>
    Array.from(element.querySelectorAll("button")).find(
      (b) => b.textContent.trim() === label,
    );

  return {
    fixture,
    controller,
    element,
    node,
    manager,
    button,
    click: (label: string) => {
      button(label).click();
      fixture.detectChanges();
      flushMicrotasks();
      fixture.detectChanges();
    },
    field: (id: string) => element.querySelector<HTMLInputElement>(`#${id}`),
    type: (id: string, value: string) => {
      const input = element.querySelector<HTMLInputElement>(`#${id}`);
      input.value = value;
      input.dispatchEvent(new Event("input"));
      input.dispatchEvent(new Event("blur"));
      fixture.detectChanges();
    },
  };
}

describe("EditNodeCatalogComponent", () => {
  useZonelessChangeDetection();

  it("creates a catalog config named after the node", fakeAsync(() => {
    const page = setup();
    const offered = !!page.button("Create config");

    page.click("Create config");

    expect(offered).toBe(true);
    expect(page.field("catalog-id").value).toBe("generate_text");
    expect(page.field("catalog-version").value).toBe("1");
    expect(page.field("catalog-package").value).toBe("some_package");
    expect(page.node.catalog).toBeUndefined();
    finish();
  }));

  it("keeps an edited config in the node and publishes it", fakeAsync(() => {
    const page = setup({
      _id: "generate_text",
      version: 1,
      package: "tools",
      category: { _id: "texts", title: "Texts" },
    });
    page.fixture.componentInstance.form.controls.version.setValue(2);
    page.type("category-title", "Text tools");

    page.click("Publish");
    const request = page.controller.expectOne("/api/nodes");
    request.flush({});
    tick(UI_DELAY);

    expect(page.node.catalog.version).toBe(2);
    expect(page.manager.status.value).toBe("dirty");
    expect(request.request.method).toBe("POST");
    expect(request.request.body.catalog).toEqual({
      _id: "generate_text",
      version: 2,
      package: "tools",
      category: { _id: "texts", title: "Text tools" },
    });
    page.controller.verify();
    finish();
  }));

  it("marks a malformed ID and a missing category and doesn't save them", fakeAsync(() => {
    const page = setup({
      _id: "generate_text",
      version: 1,
      package: "tools",
      category: { _id: "texts", title: "Texts" },
    });

    page.type("catalog-id", "Gen");
    page.type("category-title", "");

    expect(
      Array.from(page.element.querySelectorAll("tui-error"))
        .map((e) => e.textContent.trim())
        .filter(Boolean),
    ).toEqual([
      "Use 5 to 40 lowercase letters, digits or underscores.",
      "This field is required.",
    ]);
    expect(page.node.catalog._id).toBe("generate_text");
    expect(page.button("Publish").disabled).toBe(true);
    finish();
  }));

  it("removes the config from the node after the confirmation", fakeAsync(() => {
    const page = setup({ _id: "generate_text", version: 1, package: "tools" });
    const root = popupRoot();

    page.click("Remove");
    root.detectChanges();
    const question = openDialog().textContent;
    const asked = !!page.node.catalog;
    dialogButton("Remove").click();
    page.fixture.detectChanges();
    flushMicrotasks();
    page.fixture.detectChanges();

    expect(question).toContain("Remove this node's catalog entry?");
    expect(asked).toBe(true);
    expect(page.node.catalog).toBeUndefined();
    expect(page.button("Create config")).toBeDefined();
    finish();
  }));

  it("keeps the config when the confirmation is cancelled", fakeAsync(() => {
    const page = setup({ _id: "generate_text", version: 1, package: "tools" });
    const root = popupRoot();

    page.click("Remove");
    root.detectChanges();
    dialogButton("Cancel").click();
    page.fixture.detectChanges();
    flushMicrotasks();

    expect(page.node.catalog._id).toBe("generate_text");
    expect(page.button("Create config")).toBeUndefined();
    finish();
  }));
});
