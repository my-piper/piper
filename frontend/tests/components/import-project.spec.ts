import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { ImportProjectComponent } from "src/app/projects/import/import-project.component";
import { UI_DELAY } from "src/consts/ui";
import { userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import {
  configureAppTestingModule,
  OutletStubComponent,
} from "../helpers/editor";

/**
 * Wire contract (backend/api/pipelines/import-pipeline.ts):
 * POST /api/pipelines/import `{ yaml }` (Editors and admins) → the new Project;
 * refusals are DataErrors whose `details` list what is wrong.
 */
const IMPORT_URL = "/api/pipelines/import";

async function setup() {
  seedAuthorization(userPlain());
  configureAppTestingModule([
    { path: "", component: OutletStubComponent },
    { path: "projects/import", component: ImportProjectComponent },
    { path: "projects", component: OutletStubComponent },
  ]);
  const controller = TestBed.inject(HttpTestingController);
  const router = TestBed.inject(Router);
  const fixture = TestBed.createComponent(AppComponent);
  router.navigateByUrl("/projects/import");
  await vi.advanceTimersByTimeAsync(0);
  fixture.detectChanges();
  const debug = fixture.debugElement.query(
    By.directive(ImportProjectComponent),
  );
  const component = debug.componentInstance as ImportProjectComponent;
  const element = debug.nativeElement as HTMLElement;

  return {
    controller,
    component,
    element,
    importYaml: (yaml: string) => {
      component.form.patchValue({ yaml });
      (
        element.querySelector("footer button:last-child") as HTMLButtonElement
      ).click();
      fixture.detectChanges();
    },
    settle: async () => {
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      fixture.detectChanges();
    },
  };
}

describe("ImportProjectComponent", () => {
  it("returns to projects on Cancel", async () => {
    vi.useFakeTimers();
    const page = await setup();

    (page.element.querySelector("footer button") as HTMLButtonElement).click();
    await vi.advanceTimersByTimeAsync(0);

    expect(TestBed.inject(Router).url).toBe("/projects");
  });

  it("lists every problem that kept the Pipeline out and keeps the pasted YAML", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    const page = await setup();

    page.importYaml("name: Duo");
    page.controller.expectOne(IMPORT_URL).flush(
      {
        message: "Pipeline can't be imported",
        details: [
          "Node resize: uses require('sharp'), which scripts can't load any more",
          "Node qwen_edit (artworks): no installed Node Definition matches it",
        ],
      },
      { status: 400, statusText: "Bad Request" },
    );
    await page.settle();

    const alert = page.element.querySelector("[role=alert]");
    expect(alert.textContent).toContain("Pipeline can't be imported");
    expect(alert.textContent).toContain("Node resize: uses require('sharp')");
    expect(alert.textContent).toContain("Node qwen_edit (artworks)");
    expect(page.component.form.getRawValue().yaml).toBe("name: Duo");
    expect(page.component.progress.importing()).toBe(false);
    page.controller.verify();
  });

  it("clears the last error when the Pipeline is imported again", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    const page = await setup();
    page.importYaml("name: [broken");
    page.controller
      .expectOne(IMPORT_URL)
      .flush(
        { message: "Pipeline YAML is invalid" },
        { status: 400, statusText: "Bad Request" },
      );
    await page.settle();

    page.importYaml("name: Fixed pipeline");

    expect(page.element.querySelector("[role=alert]")).toBeNull();
    page.controller.expectOne(IMPORT_URL);
    page.controller.verify();
  });
});
