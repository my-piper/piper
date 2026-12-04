import { HttpTestingController } from "@angular/common/http/testing";
import { fakeAsync, TestBed, tick } from "@angular/core/testing";
import { AssetsComponent } from "src/app/assets/assets.component";
import { UI_DELAY } from "src/consts/ui";
import { UserKind, userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule, finish } from "../helpers/editor";
import { dialogButton, openDialog, popupRoot } from "../helpers/taiga";
import { useZonelessChangeDetection } from "../helpers/zoneless";

const FOLDER_DEBOUNCE = 1000;

const ASSET = {
  _id: "a1",
  createdAt: "2026-01-02T03:04:05.000Z",
  folder: "photos",
  type: "archive",
  format: "zip",
  url: "https://cdn.example.com/a1.zip",
};

function setup(user: UserKind, assets: object[] = []) {
  seedAuthorization(userPlain(user));
  configureAppTestingModule();
  const fixture = TestBed.createComponent(AssetsComponent);
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain(user)));
  controller.expectOne("/api/assets/folders").flush(["photos"]);
  controller.expectOne("/api/assets").flush(assets);
  tick(UI_DELAY);
  fixture.detectChanges();
  const element: HTMLElement = fixture.nativeElement;

  return {
    fixture,
    controller,
    element,
    deleteButton: () =>
      element.querySelector<HTMLButtonElement>(
        'button[aria-label="Delete asset"]',
      ),
    folder: () =>
      element.querySelector<HTMLInputElement>(
        'input[placeholder="Folder name"]',
      ),
  };
}

function type(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

describe("AssetsComponent", () => {
  useZonelessChangeDetection();

  it("loads the assets of the typed folder", fakeAsync(() => {
    const page = setup("admin");

    type(page.folder(), "photos");
    tick(FOLDER_DEBOUNCE);
    const request = page.controller.expectOne(
      (r) => r.method === "GET" && r.url === "/api/assets",
    );
    request.flush([]);
    tick(UI_DELAY);

    expect(request.request.params.get("folder")).toBe("photos");
    page.controller.verify();
    finish();
  }));

  it("hides the folder field from non-admins", fakeAsync(() => {
    const page = setup("owner");

    expect(page.folder()).toBeNull();
    page.controller.verify();
    finish();
  }));

  it("deletes an asset after the confirmation", fakeAsync(() => {
    const page = setup("owner", [ASSET]);
    const root = popupRoot();

    page.deleteButton().click();
    root.detectChanges();
    tick();
    page.controller.expectNone("/api/assets/a1");
    const question = openDialog().textContent;
    dialogButton("Delete").click();
    const request = page.controller.expectOne("/api/assets/a1");
    request.flush(null);
    tick(UI_DELAY);
    page.fixture.detectChanges();

    expect(question).toContain("Delete this asset?");
    expect(request.request.method).toBe("DELETE");
    expect(page.deleteButton()).toBeNull();
    page.controller.verify();
    finish();
  }));

  it("keeps an asset when the confirmation is cancelled", fakeAsync(() => {
    const page = setup("owner", [ASSET]);
    const root = popupRoot();

    page.deleteButton().click();
    root.detectChanges();
    tick();
    dialogButton("Cancel").click();
    tick();
    page.fixture.detectChanges();

    page.controller.expectNone("/api/assets/a1");
    expect(page.deleteButton()).not.toBeNull();
    page.controller.verify();
    finish();
  }));
});
