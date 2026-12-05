import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { ImportPackageComponent } from "src/app/node-packages/import/import-package.component";
import { UI_DELAY } from "src/consts/ui";
import { userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import {
  configureAppTestingModule,
  OutletStubComponent,
} from "../helpers/editor";

/**
 * Wire contract (backend/api/node-packages/upload-archive.ts, admin only):
 * POST /api/node-packages/actions/upload-archive, multipart `file` →
 * `{ nodePackage, version, nodes, dropped }`; rejections are DataErrors with
 * `details` listing the offending files.
 */
const UPLOAD_URL = "/api/node-packages/actions/upload-archive";

async function setup() {
  seedAuthorization(userPlain("admin"));
  configureAppTestingModule([
    { path: "", component: OutletStubComponent },
    { path: "packages/import", component: ImportPackageComponent },
    { path: "packages", component: OutletStubComponent },
  ]);
  const controller = TestBed.inject(HttpTestingController);
  const router = TestBed.inject(Router);
  const fixture = TestBed.createComponent(AppComponent);
  router.navigateByUrl("/packages/import");
  await vi.advanceTimersByTimeAsync(0);
  fixture.detectChanges();
  const element = fixture.debugElement.query(
    By.directive(ImportPackageComponent),
  ).nativeElement as HTMLElement;

  return {
    fixture,
    element,
    controller,
    router,
    choose: (file: File) => {
      const input = element.querySelector(
        "input[type=file]",
      ) as HTMLInputElement;
      const files = new DataTransfer();
      files.items.add(file);
      input.files = files.files;
      input.dispatchEvent(new Event("change"));
      fixture.detectChanges();
    },
    settle: async () => {
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      fixture.detectChanges();
    },
  };
}

describe("ImportPackageComponent", () => {
  it("uploads a chosen zip as a package archive and returns to packages", async () => {
    vi.useFakeTimers();
    const page = await setup();
    const zip = new File(["PK"], "artworks.zip", { type: "application/zip" });

    page.choose(zip);
    const request = page.controller.expectOne(UPLOAD_URL);
    request.flush({
      nodePackage: "artworks",
      version: 3,
      nodes: ["ask_llm_agent"],
      dropped: [],
    });
    await page.settle();

    expect(request.request.method).toBe("POST");
    expect((request.request.body as FormData).get("file")).toEqual(zip);
    expect(page.router.url).toBe("/packages");
    page.controller.verify();
  });

  it("shows why an archive was rejected", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 400");
    const page = await setup();

    page.choose(new File(["PK"], "artworks.zip"));
    page.controller.expectOne(UPLOAD_URL).flush(
      {
        message: "Archive imports files outside of it",
        details: ["utils.js:2: ../../utils/node.js"],
      },
      { status: 400, statusText: "Bad Request" },
    );
    await page.settle();

    expect(page.router.url).toBe("/packages/import");
    const informer = page.element.querySelector("[role=alert]");
    expect(informer.textContent).toContain(
      "Archive imports files outside of it",
    );
    expect(informer.textContent).toContain("utils.js:2: ../../utils/node.js");
  });
});
