import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { AssetsComponent, PAGE_SIZE } from "src/app/assets/assets.component";
import { UI_DELAY } from "src/consts/ui";
import { UserKind, userPlain } from "../fixtures/plain";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule } from "../helpers/editor";
import { expectConsoleError } from "../helpers/console";
import { projectA } from "../fixtures/models";
import { dialogButton, openDialog, popupRoot } from "../helpers/taiga";

const FOLDER_DEBOUNCE = 300;

const ARCHIVE = {
  _id: "a1",
  createdAt: "2026-01-02T03:04:05.000Z",
  folder: "photos",
  type: "archive",
  format: "zip",
  url: "https://cdn.example.com/a1.zip",
};

const IMAGE = {
  _id: "i1",
  createdAt: "2026-01-03T03:04:05.000Z",
  type: "image",
  format: "png",
  width: 1024,
  height: 768,
  url: "https://cdn.example.com/i1.png",
};

/** A full page of assets, the last one with `cursor`. */
function fullPage(cursor: string) {
  return Array.from({ length: PAGE_SIZE }, (_, i) => ({
    ...ARCHIVE,
    _id: `asset_${cursor}_${i}`,
    cursor: i === PAGE_SIZE - 1 ? cursor : `${cursor}_${i}`,
  }));
}

interface Options {
  mode?: "default" | "select";
  project?: boolean;
  assets?: object[];
}

async function setup(
  user: UserKind,
  { mode, project, assets = [] }: Options = {},
) {
  seedAuthorization(userPlain(user));
  configureAppTestingModule();
  const fixture = TestBed.createComponent(AssetsComponent);
  if (mode) {
    fixture.componentRef.setInput("mode", mode);
  }
  if (project) {
    fixture.componentRef.setInput("project", projectA());
  }
  fixture.detectChanges();
  const controller = TestBed.inject(HttpTestingController);
  controller.match("/api/me").forEach((r) => r.flush(userPlain(user)));
  controller.expectOne("/api/assets/folders").flush(["photos"]);
  // GET /api/assets pages by `limit` and `cursor`; a page shorter than
  // `limit` is the last one (ADR 0028)
  const expectList = () =>
    controller.expectOne((r) => r.method === "GET" && r.url === "/api/assets");
  const answer = async (list: TestRequest, page: object[]) => {
    list.flush(page);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  };
  const first = expectList();
  await answer(first, assets);
  const element: HTMLElement = fixture.nativeElement;
  const find = <T extends Element = HTMLElement>(selector: string) =>
    element.querySelector<T>(selector);

  return {
    fixture,
    controller,
    element,
    find,
    first,
    expectList,
    answer,
    cards: () => element.querySelectorAll("li.card[data-asset]").length,
    loadMore: () => find("[data-testid=load-more]"),
    deleteButton: () => find<HTMLButtonElement>('[aria-label="Delete asset"]'),
    folder: () => find<HTMLInputElement>("[data-testid=folder-filter] input"),
    uploadInput: () => find<HTMLInputElement>("[data-testid=upload-input]"),
  };
}

function type(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

function choose(input: HTMLInputElement, files: File[]) {
  const transfer = new DataTransfer();
  files.forEach((file) => transfer.items.add(file));
  input.files = transfer.files;
  input.dispatchEvent(new Event("change"));
}

function file(name: string) {
  return new File(["x"], name, { type: "image/png" });
}

describe("AssetsComponent", () => {
  it("loads the assets of the typed folder", async () => {
    vi.useFakeTimers();
    const page = await setup("admin");
    popupRoot();

    type(page.folder(), "renders");
    await vi.advanceTimersByTimeAsync(FOLDER_DEBOUNCE);
    const request = page.controller.expectOne(
      (r) => r.method === "GET" && r.url === "/api/assets",
    );
    request.flush([]);
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.params.get("folder")).toBe("renders");
    page.controller.verify();
  });

  it("filters by the folder of a card", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { assets: [ARCHIVE] });

    page.find<HTMLButtonElement>("[data-testid=asset-folder]").click();
    const request = page.controller.expectOne(
      (r) => r.method === "GET" && r.url === "/api/assets",
    );
    request.flush([]);
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect(request.request.params.get("folder")).toBe("photos");
    page.controller.verify();
  });

  it("heads the Project tab with its name", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { project: true });

    expect(page.find("header.toolbar h2")?.textContent).toBe("Assets");
  });

  it("leaves the title of the global page to the top bar", async () => {
    vi.useFakeTimers();
    const page = await setup("owner");

    expect(page.find("h2")).toBeNull();
  });

  it("hides the folder field from non-admins", async () => {
    vi.useFakeTimers();
    const page = await setup("owner");

    expect(page.folder()).toBeNull();
    page.controller.verify();
  });

  it("captions a card with its format, size and date", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { assets: [IMAGE] });

    const caption = page.find("[data-asset=i1] .caption").textContent;

    expect(caption).toMatch(/PNG\s*·\s*1024×768/);
    expect(caption).toContain("3 Jan 2026");
  });

  it("says so when there are no assets", async () => {
    vi.useFakeTimers();
    const page = await setup("owner");

    const empty = page.find("[data-testid=assets-empty]");

    expect(empty.textContent).toContain("No assets yet");
  });

  it("shows a load error on the page", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 500");
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule();
    const fixture = TestBed.createComponent(AssetsComponent);
    fixture.detectChanges();
    const controller = TestBed.inject(HttpTestingController);
    controller.match("/api/me").forEach((r) => r.flush(userPlain("owner")));
    controller.expectOne("/api/assets/folders").flush([]);

    controller
      .expectOne((r) => r.url === "/api/assets")
      .flush({ message: "Storage down" }, { status: 500, statusText: "Error" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    const error = (fixture.nativeElement as HTMLElement).querySelector(
      "[data-testid=assets-error]",
    );
    expect(error).not.toBeNull();
  });

  it("uploads several files one after another", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { mode: "select" });
    const selected: string[] = [];
    page.fixture.componentInstance.selected.subscribe((a) =>
      selected.push(a._id),
    );

    choose(page.uploadInput(), [file("one.png"), file("two.png")]);
    page.fixture.detectChanges();
    const placeholders = page.element.querySelectorAll(
      "[data-testid=pending-upload]",
    ).length;
    page.controller
      .expectOne((r) => r.method === "POST")
      .flush({ ...IMAGE, _id: "u1" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.controller
      .expectOne((r) => r.method === "POST")
      .flush({ ...IMAGE, _id: "u2" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(placeholders).toBe(2);
    expect(
      page.element.querySelectorAll("[data-testid=pending-upload]"),
    ).toHaveLength(0);
    expect(page.find("[data-asset=u1]")).not.toBeNull();
    expect(page.find("[data-asset=u2]")).not.toBeNull();
    expect(selected).toEqual(["u2"]);
    page.controller.verify();
  });

  it("reports a failed upload in a notification", async () => {
    vi.useFakeTimers();
    expectConsoleError("Process HTTP error 413");
    const page = await setup("owner");
    const root = popupRoot();

    choose(page.uploadInput(), [file("big.png")]);
    page.controller
      .expectOne((r) => r.method === "POST")
      .flush({ message: "Too large" }, { status: 413, statusText: "Error" });
    await vi.advanceTimersByTimeAsync(0);
    root.detectChanges();
    page.fixture.detectChanges();

    expect(
      document.querySelector("tui-notification-alert")?.textContent,
    ).toContain("Upload failed");
    expect(page.find("[data-testid=pending-upload]")).toBeNull();
    expect(page.find("[data-testid=assets-error]")).toBeNull();
    page.controller.verify();
  });

  it("puts a new upload into the typed folder", async () => {
    vi.useFakeTimers();
    const page = await setup("admin");
    popupRoot();
    type(page.folder(), "renders");
    await vi.advanceTimersByTimeAsync(FOLDER_DEBOUNCE);
    page.controller.expectOne((r) => r.method === "GET").flush([]);
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    choose(page.uploadInput(), [file("one.png")]);
    const request = page.controller.expectOne((r) => r.method === "POST");
    request.flush({ ...IMAGE, _id: "u1" });
    await vi.advanceTimersByTimeAsync(UI_DELAY);

    expect((request.request.body as FormData).get("folder")).toBe("renders");
    page.controller.verify();
  });

  it("hides folder, delete and caption in the picker", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { mode: "select", assets: [ARCHIVE] });

    expect(page.find("h2")).toBeNull();
    expect(page.find("[data-testid=asset-folder]")).toBeNull();
    expect(page.deleteButton()).toBeNull();
    expect(page.find(".caption")).toBeNull();
  });

  it("deletes an asset after the confirmation", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { assets: [ARCHIVE] });
    const root = popupRoot();

    page.deleteButton().click();
    root.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    page.controller.expectNone("/api/assets/a1");
    const question = openDialog().textContent;
    dialogButton("Delete").click();
    const request = page.controller.expectOne("/api/assets/a1");
    request.flush(null);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    page.fixture.detectChanges();

    expect(question).toContain("Delete this asset?");
    expect(request.request.method).toBe("DELETE");
    expect(page.deleteButton()).toBeNull();
    page.controller.verify();
  });

  it("keeps an asset when the confirmation is cancelled", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { assets: [ARCHIVE] });
    const root = popupRoot();

    page.deleteButton().click();
    root.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    dialogButton("Cancel").click();
    await vi.advanceTimersByTimeAsync(0);
    page.fixture.detectChanges();

    page.controller.expectNone("/api/assets/a1");
    expect(page.deleteButton()).not.toBeNull();
    page.controller.verify();
  });

  it("asks for a page of its size, the next one after the last asset's cursor", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { assets: fullPage("cursor_a") });

    page.fixture.componentInstance.pager.loadMore();
    const next = page.expectList();
    await page.answer(next, [{ ...IMAGE, cursor: "cursor_b" }]);

    expect(page.first.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(page.first.request.params.has("cursor")).toBe(false);
    expect(next.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(next.request.params.get("cursor")).toBe("cursor_a");
    expect(page.cards()).toBe(PAGE_SIZE + 1);
    page.controller.verify();
  });

  it("offers no further page after one shorter than its size", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { assets: fullPage("cursor_a") });
    const offeredAfterFull = !!page.loadMore();

    page.fixture.componentInstance.pager.loadMore();
    await page.answer(page.expectList(), [{ ...IMAGE, cursor: "cursor_b" }]);

    expect(offeredAfterFull).toBe(true);
    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });

  it("offers no further page after a first one shorter than its size", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", {
      assets: [{ ...IMAGE, cursor: "cursor_a" }],
    });

    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });

  it("starts the list over for another folder", async () => {
    vi.useFakeTimers();
    const page = await setup("owner", { assets: fullPage("cursor_a") });

    page.find<HTMLButtonElement>("[data-testid=asset-folder]").click();
    const filtered = page.expectList();
    await page.answer(filtered, [{ ...ARCHIVE, cursor: "cursor_b" }]);

    expect(filtered.request.params.has("cursor")).toBe(false);
    expect(page.cards()).toBe(1);
    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });
});
