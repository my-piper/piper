import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { Router } from "@angular/router";
import { AppComponent } from "src/app/app.component";
import { NodePackagesComponent } from "src/app/node-packages/node-packages.component";
import { EditPackageComponent } from "src/app/node-packages/edit/edit-package.component";
import { NodePackage } from "src/models/node-package";
import { UI_DELAY } from "src/consts/ui";
import { Plain, userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";
import {
  configureAppTestingModule,
  OutletStubComponent,
} from "../helpers/editor";
import { SocketDouble } from "../helpers/socket";
import { dialogButton, openDialog } from "../helpers/taiga";
import { PACKAGES_ROOM } from "src/consts/rooms";

/**
 * Wire contracts (backend/api/node-packages, admin only):
 * - GET /api/node-packages → stored packages with nodeCount;
 * - GET /api/node-packages/updates/state, POST …/updates/check and
 *   POST …/updates/apply → `{ status: "checking" | "updating" | null,
 *   updates: [{ current, updated?, errors? }] }`
 *   (packages/node-packages/packages-update-state.ts);
 * - DELETE /api/node-packages/:_id → null.
 * Package updates are announced in the `packages` room as
 * `package_updated` (packages/node-packages/catalog/write.ts).
 */
const PACKAGES_URL = "/api/node-packages";
const STATE_URL = "/api/node-packages/updates/state";
const CHECK_URL = "/api/node-packages/updates/check";
const APPLY_URL = "/api/node-packages/updates/apply";
/** Delay between update-state polls while checking or updating. */
const POLL_DELAY = 2000;

function packagesPlain(): Plain[] {
  return [
    {
      _id: "text_tools",
      title: "Text tools",
      description: "Text helpers",
      version: 2,
      nodeCount: 3,
      readme: "Release **notes**",
      public: true,
    },
    {
      _id: "image_tools",
      title: "Image tools",
      description: "Image helpers",
      version: 1,
      nodeCount: 0,
    },
  ];
}

function updatesStatePlain(status: string | null = null): Plain {
  return {
    status,
    updates: [
      {
        current: packagesPlain()[0],
        updated: { ...packagesPlain()[0], version: 3 },
      },
      { current: packagesPlain()[1], errors: "Can't fetch package" },
    ],
  };
}

/** Renders the admin packages page inside the real app root. Call on a fake clock (`vi.useFakeTimers()`). */
async function setup(initialUrl = "/packages") {
  seedAuthorization(userPlain("admin"));
  configureAppTestingModule([
    { path: "", component: OutletStubComponent },
    {
      path: "packages",
      component: NodePackagesComponent,
      children: [
        { path: "add", component: OutletStubComponent },
        { path: "import", component: OutletStubComponent },
      ],
    },
  ]);
  const controller = TestBed.inject(HttpTestingController);
  const socket = TestBed.inject(SocketDouble);
  const router = TestBed.inject(Router);

  const fixture = TestBed.createComponent(AppComponent);
  router.navigateByUrl(initialUrl);
  await vi.advanceTimersByTimeAsync(0);
  fixture.detectChanges();

  const element = fixture.debugElement.query(
    By.directive(NodePackagesComponent),
  ).nativeElement as HTMLElement;
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  };

  return {
    fixture,
    element,
    controller,
    socket,
    router,
    settle,
    component: () =>
      fixture.debugElement.query(By.directive(NodePackagesComponent))
        ?.componentInstance as NodePackagesComponent,
    rows: () =>
      Array.from(element.querySelectorAll("tbody tr:not(.loading)")).map((tr) =>
        tr.querySelector("td:nth-child(1)").textContent.trim(),
      ),
    checkButton: () =>
      element.querySelector(".app-container > header button") as HTMLElement,
    /** Answers the two initial requests. */
    load: async (state = updatesStatePlain(), packages = packagesPlain()) => {
      controller.expectOne(PACKAGES_URL).flush(packages);
      controller.expectOne(STATE_URL).flush(state);
      await vi.advanceTimersByTimeAsync(UI_DELAY);
      fixture.detectChanges();
    },
  };
}

describe("NodePackagesComponent", () => {
  describe("loading", () => {
    it("keeps counts after metadata edits and shows zero for a new package", async () => {
      vi.useFakeTimers();
      const page = await setup();
      await page.load();
      const editor =
        TestBed.createComponent(EditPackageComponent).componentInstance;
      page.component().activate(editor);

      editor.saved.emit(
        new NodePackage({ ...packagesPlain()[0], nodeCount: undefined }),
      );
      editor.added.emit(new NodePackage({ _id: "empty", title: "Empty" }));
      await vi.advanceTimersByTimeAsync(0);
      page.fixture.detectChanges();

      expect(
        Array.from(
          page.element.querySelectorAll("tbody tr td:nth-child(4)"),
        ).map((cell) => cell.textContent.trim()),
      ).toEqual(["0", "3", "0"]);
      page.controller.verify();
    });

    it("lists packages after a loading row and joins the updates room", async () => {
      vi.useFakeTimers();
      const page = await setup();

      const loading = page.element.querySelector("tr.loading");
      await page.load();

      expect(loading).not.toBeNull();
      expect(page.element.querySelector("tr.loading")).toBeNull();
      expect(page.rows()).toEqual(["Text tools", "Image tools"]);
      expect(
        Array.from(
          page.element.querySelectorAll("tbody tr td:nth-child(4)"),
        ).map((cell) => cell.textContent.trim()),
      ).toEqual(["3", "0"]);
      expect(
        page.element.querySelectorAll(
          "a[href='/api/node-packages/text_tools/export']",
        ).length,
      ).toBe(1);
      expect(page.socket.emittedEvents("join_room")).toEqual([PACKAGES_ROOM]);
      page.controller.verify();
    });

    it("shows a failed load", async () => {
      vi.useFakeTimers();
      expectConsoleError("Process HTTP error 403");
      const page = await setup();

      page.controller
        .expectOne(PACKAGES_URL)
        .flush("Forbidden", { status: 403, statusText: "Forbidden" });
      page.controller.expectOne(STATE_URL).flush(updatesStatePlain());
      await page.settle();

      expect(page.element.querySelector("[role=alert]").textContent).toContain(
        "Forbidden",
      );
      expect(page.rows()).toEqual([]);
    });

    it("reloads the list when a package update is announced", async () => {
      vi.useFakeTimers();
      const page = await setup();
      await page.load();

      page.socket.receive("package_updated", { nodePackage: "text_tools" });
      page.controller
        .expectOne(PACKAGES_URL)
        .flush([{ ...packagesPlain()[0], title: "Text tools v3" }]);
      await page.settle();

      expect(page.rows()).toEqual(["Text tools v3"]);
      page.controller.verify();
    });

    it("leaves the updates room and stops listening when closed", async () => {
      vi.useFakeTimers();
      const page = await setup();
      await page.load();

      page.router.navigateByUrl("/");
      await vi.advanceTimersByTimeAsync(0);
      page.fixture.detectChanges();

      expect(page.socket.emittedEvents("leave_room")).toEqual([PACKAGES_ROOM]);
      expect(page.socket.listenerCount("package_updated")).toBe(0);
    });
  });

  describe("updates", () => {
    it("counts available updates and update errors", async () => {
      vi.useFakeTimers();
      const page = await setup();

      await page.load();

      const badges = Array.from(
        page.checkButton().querySelectorAll("[tuiBadge]"),
      ).map((b) => [
        b.className.includes("update-errors"),
        b.textContent.trim(),
      ]);
      expect(badges).toEqual([
        [false, "1"],
        [true, "1"],
      ]);
    });

    it("polls the update state while a check is running", async () => {
      vi.useFakeTimers();
      const page = await setup();
      await page.load(updatesStatePlain("checking"));
      const busy = page.checkButton().textContent.trim();

      await vi.advanceTimersByTimeAsync(POLL_DELAY);
      page.controller.expectOne(STATE_URL).flush(updatesStatePlain());
      await page.settle();
      await vi.advanceTimersByTimeAsync(POLL_DELAY);

      expect(busy).toBe("Checking");
      expect(page.checkButton().textContent).toContain("Check updates");
      page.controller.verify();
    });

    it("starts a check and follows its state", async () => {
      vi.useFakeTimers();
      const page = await setup();
      await page.load({ status: null, updates: [] });

      page.checkButton().click();
      page.fixture.detectChanges();
      const request = page.controller.expectOne(CHECK_URL);
      request.flush(updatesStatePlain("checking"));
      await page.settle();
      const status = page.checkButton().textContent.trim();
      await vi.advanceTimersByTimeAsync(POLL_DELAY);
      page.controller.expectOne(STATE_URL).flush(updatesStatePlain());
      await page.settle();

      expect(request.request.method).toBe("POST");
      expect(status).toBe("Checking");
      expect(page.checkButton().querySelector("[tuiBadge]").textContent).toBe(
        "1",
      );
      page.controller.verify();
    });

    it("applies updates and follows their state", async () => {
      vi.useFakeTimers();
      const page = await setup();
      await page.load();

      page.component().update();
      const request = page.controller.expectOne(APPLY_URL);
      request.flush(updatesStatePlain("updating"));
      await page.settle();
      const status = page.checkButton().textContent.trim();
      await vi.advanceTimersByTimeAsync(POLL_DELAY);
      page.controller.expectOne(STATE_URL).flush({ status: null, updates: [] });
      await page.settle();

      expect(request.request.method).toBe("POST");
      expect(status).toBe("Updating");
      expect(page.checkButton().querySelector("[tuiBadge]")).toBeNull();
      page.controller.verify();
    });
  });

  describe("removing", () => {
    it("links a package's Edit button to its edit form", async () => {
      vi.useFakeTimers();
      const page = await setup();
      await page.load();

      const edit = page.element.querySelector<HTMLAnchorElement>(
        "tbody tr td.actions a.edit",
      );

      expect(edit.getAttribute("href")).toBe("/packages/text_tools");
      page.controller.verify();
    });

    it("deletes a package after the confirmation and drops the row", async () => {
      vi.useFakeTimers();
      const page = await setup();
      await page.load();

      page.element
        .querySelector<HTMLButtonElement>("tbody tr button.delete")
        .click();
      await page.settle();
      page.controller.expectNone(`${PACKAGES_URL}/text_tools`);
      const question = openDialog().textContent;
      dialogButton("Delete").click();
      const request = page.controller.expectOne(`${PACKAGES_URL}/text_tools`);
      request.flush(null);
      await page.settle();

      expect(question).toContain("Delete node package?");
      expect(question).toContain("«Text tools» will be deleted");
      expect(request.request.method).toBe("DELETE");
      expect(page.rows()).toEqual(["Image tools"]);
      page.controller.verify();
    });

    it("keeps the package when the deletion is cancelled", async () => {
      vi.useFakeTimers();
      const page = await setup();
      await page.load();

      page.element
        .querySelector<HTMLButtonElement>("tbody tr button.delete")
        .click();
      await page.settle();
      dialogButton("Cancel").click();
      await page.settle();

      page.controller.expectNone(`${PACKAGES_URL}/text_tools`);
      expect(page.rows()).toEqual(["Text tools", "Image tools"]);
      page.controller.verify();
    });

    it("keeps the row when deleting fails", async () => {
      vi.useFakeTimers();
      expectConsoleError("Process HTTP error 404");
      const page = await setup();
      await page.load();

      page.component().remove(page.component().packages()[1]);
      page.controller
        .expectOne(`${PACKAGES_URL}/image_tools`)
        .flush("Not found", { status: 404, statusText: "Not Found" });
      await page.settle();

      expect(page.rows()).toEqual(["Text tools", "Image tools"]);
      expect(page.element.querySelector("[role=alert]").textContent).toContain(
        "Not found",
      );
    });
  });

  describe("modal", () => {
    it("shows routed content in a dialog and returns to packages on close", async () => {
      const page = await (async () => {
        vi.useFakeTimers();
        const page = await setup("/packages/add");
        await page.load();
        await vi.runOnlyPendingTimersAsync();
        vi.useRealTimers();
        return page;
      })();
      const modal = () => document.querySelector("tui-dialog");

      page.fixture.detectChanges();
      await expect
        .poll(() => {
          page.fixture.detectChanges();
          return modal()?.textContent;
        })
        .toContain("outlet");
      expect(page.component().packages()).toHaveLength(2);

      await page.router.navigateByUrl("/packages/import");
      page.fixture.detectChanges();

      expect(page.router.url).toBe("/packages/import");
      expect(modal()?.textContent).toContain("outlet");

      (modal().querySelector("button[tuiButtonX]") as HTMLElement).click();
      await expect
        .poll(() => {
          page.fixture.detectChanges();
          return page.router.url;
        })
        .toBe("/packages");
      await expect.poll(modal).toBeNull();
      page.controller.verify();
    });
  });
});
