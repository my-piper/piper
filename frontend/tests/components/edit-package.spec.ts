import { fakeAsync, TestBed } from "@angular/core/testing";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import { EditPackageComponent } from "src/app/node-packages/edit/edit-package.component";
import { NodePackage } from "src/models/node-package";
import { configureAppTestingModule, finish } from "../helpers/editor";

/**
 * Wire contract: POST /api/node-packages/:_id publishes the package's new
 * description and needs a version greater than the installed one
 * (backend/packages/node-packages/catalog).
 */
function setup(nodePackage: NodePackage | undefined) {
  configureAppTestingModule();
  TestBed.overrideProvider(ActivatedRoute, {
    useValue: { data: of({ nodePackage }) },
  });
  const fixture = TestBed.createComponent(EditPackageComponent);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe("EditPackageComponent", () => {
  it("asks for a greater version when editing an installed package", fakeAsync(() => {
    const element = setup(
      new NodePackage({ _id: "tools", title: "Tools", version: 4 }),
    );

    const hint = element.querySelector(".hint");

    expect(hint.textContent.replace(/\s+/g, " ").trim()).toBe(
      "Saving publishes a new version: set the version above 4.",
    );
    finish();
  }));

  it("shows no version hint for a new package", fakeAsync(() => {
    const element = setup(undefined);

    const hint = element.querySelector(".hint");

    expect(hint).toBeNull();
    finish();
  }));
});
