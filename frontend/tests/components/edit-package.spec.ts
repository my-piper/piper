import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import {
  EditPackageComponent,
  packageId,
} from "src/app/node-packages/edit/edit-package.component";
import { UI_DELAY } from "src/consts/ui";
import { NodePackage } from "src/models/node-package";
import { configureAppTestingModule } from "../helpers/editor";
import { fieldError, markedInvalid } from "../helpers/taiga";
import { bindRouteData } from "../helpers/component";

/**
 * Wire contract: POST /api/node-packages adds a package and
 * POST /api/node-packages/:_id publishes a new version of one, which needs a
 * version greater than the installed one (backend/packages/node-packages/catalog).
 * The body holds only the package's own fields (schemas/node-package.json,
 * `additionalProperties: false`).
 */
function setup(nodePackage: NodePackage | undefined) {
  configureAppTestingModule();
  TestBed.overrideProvider(ActivatedRoute, {
    useValue: { data: of({ nodePackage }) },
  });
  const fixture = TestBed.createComponent(EditPackageComponent);
  bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  const input = (id: string) =>
    element.querySelector(`#package-${id}`) as HTMLInputElement;
  return {
    fixture,
    element,
    component: fixture.componentInstance,
    controller: TestBed.inject(HttpTestingController),
    input,
    type: (id: string, value: string) => {
      input(id).value = value;
      input(id).dispatchEvent(new Event("input"));
      input(id).dispatchEvent(new Event("blur"));
      fixture.detectChanges();
    },
    save: () => {
      (
        element.querySelector("button[type=submit]") as HTMLButtonElement
      ).click();
      fixture.detectChanges();
    },
  };
}

function installed() {
  return new NodePackage({
    _id: "tools",
    title: "Tools",
    description: "Helpers",
    version: 4,
    nodeCount: 3,
  });
}

describe("packageId", () => {
  it("turns a title into a lowercase underscore ID", () => {
    const id = packageId("  Text & Image tools 2 ");

    expect(id).toBe("text_image_tools_2");
  });
});

describe("EditPackageComponent", () => {
  it("offers the next version and keeps the ID of an installed package", async () => {
    vi.useFakeTimers();
    const page = setup(installed());

    const hint = page.element.querySelector(".version-hint");

    expect(hint.textContent.replace(/\s+/g, " ").trim()).toBe(
      "Current: 4. Saving publishes a greater version.",
    );
    expect(page.component.form.controls.version.value).toBe(5);
    expect(page.input("id").disabled).toBe(true);
    expect(page.input("title").value).toBe("Tools");
  });

  it("refuses a version that isn't above the installed one", async () => {
    vi.useFakeTimers();
    const page = setup(installed());

    page.component.form.controls.version.setValue(4);
    page.save();

    expect(markedInvalid(page.input("version"))).toBe(true);
    expect(
      fieldError(
        page.element.querySelector("tui-error[formcontrolname=version]"),
      ),
    ).toBe("Set a version above 4.");
    page.controller.expectNone("/api/node-packages/tools");
  });

  it("derives the ID of a new package from its title until it is edited", async () => {
    vi.useFakeTimers();
    const page = setup(undefined);

    page.type("title", "Text tools");
    const derived = page.input("id").value;
    page.type("id", "texts");
    page.type("title", "Text tools 2");

    expect(derived).toBe("text_tools");
    expect(page.input("id").value).toBe("texts");
    expect(page.element.querySelector(".version-hint")).toBeNull();
  });

  it("posts only the package's own fields and reports the saved package", async () => {
    vi.useFakeTimers();
    const page = setup(installed());
    const saved: NodePackage[] = [];
    page.component.saved.subscribe((p) => saved.push(p));

    page.type("url", "https://example.com/tools.yaml");
    page.save();
    const request = page.controller.expectOne("/api/node-packages/tools");
    request.flush({ ...request.request.body, nodeCount: 3 });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.body).toEqual({
      _id: "tools",
      title: "Tools",
      version: 5,
      description: "Helpers",
      url: "https://example.com/tools.yaml",
      public: false,
    });
    expect(saved.map((p) => p.version)).toEqual([5]);
    page.controller.verify();
  });

  it("marks a malformed ID and updates URL", async () => {
    vi.useFakeTimers();
    const page = setup(undefined);

    page.type("id", "No");
    page.type("url", "example.com");

    expect(markedInvalid(page.input("id"))).toBe(true);
    expect(
      fieldError(page.element.querySelector("tui-error[formcontrolname=url]")),
    ).toBe("Enter a link starting with http:// or https://.");
  });
});
