import {
  HttpTestingController,
  TestRequest,
} from "@angular/common/http/testing";
import { ChangeDetectionStrategy, Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import {
  ArtefactsComponent,
  PAGE_SIZE,
} from "src/app/artefacts/artefacts.component";
import { ArtefactsFilter } from "src/app/artefacts/models";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { artefactPlain } from "../fixtures/plain";
import { configureAppTestingModule } from "../helpers/editor";

import { UI_DELAY } from "src/consts/ui";

/**
 * GET /api/artefacts lists the artefacts matching the filter
 * (backend/api/artefacts/list.ts).
 */
@Component({
  selector: "app-artefacts-host",
  imports: [ArtefactsComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `<app-artefacts
    [filter]="{ project: 'project_aaaa' }"
  ></app-artefacts>`,
})
class ArtefactsHostComponent {}

/**
 * A host whose filter a spec changes, as the node panel's output type. The
 * list starts below the viewport, so its end never loads the next page by
 * itself: these specs call `loadMore()` (the sentinel's intersection is
 * covered in projects.spec.ts).
 */
@Component({
  selector: "app-artefacts-filter-host",
  imports: [ArtefactsComponent],
  template: `
    <div style="block-size: 200vh"></div>
    <app-artefacts mode="select" [filter]="filter()"></app-artefacts>
  `,
})
class FilterHostComponent {
  readonly filter = signal<Partial<ArtefactsFilter>>({
    project: "project_aaaa",
    type: "image",
  });
}

/**
 * A listed archive artefact: a button in select mode, so no image loads
 * (and fails) while a spec runs.
 */
function archive(_id: string, cursor: string) {
  return {
    ...artefactPlain(),
    _id,
    type: "archive",
    title: `Archive ${_id}`,
    data: { url: `https://cdn.test/${_id}.zip` },
    cursor,
  };
}

/** A full page of artefacts, the last one with `cursor`. */
function fullPage(cursor: string) {
  return Array.from({ length: PAGE_SIZE }, (_, i) =>
    archive(
      `artefact_${cursor}_${i}`,
      i === PAGE_SIZE - 1 ? cursor : `${cursor}_${i}`,
    ),
  );
}

/** Renders the filter host and answers its first page with `artefacts`. */
async function setup(artefacts: object[]) {
  configureAppTestingModule();
  const controller = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(FilterHostComponent);
  fixture.detectChanges();
  // GET /api/artefacts pages by `limit` and `cursor`; a page shorter than
  // `limit` is the last one (ADR 0028)
  const expectList = () =>
    controller.expectOne(
      (r) => r.method === "GET" && r.url === "/api/artefacts",
    );
  const answer = async (list: TestRequest, page: object[]) => {
    list.flush(page);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
  };
  const first = expectList();
  await answer(first, artefacts);
  const element: HTMLElement = fixture.nativeElement;

  return {
    fixture,
    controller,
    first,
    expectList,
    answer,
    pager: () =>
      (
        fixture.debugElement.query(By.directive(ArtefactsComponent))
          .componentInstance as ArtefactsComponent
      ).pager,
    listed: () => element.querySelectorAll(".artefacts button").length,
    loadMore: () => element.querySelector("[data-testid=load-more]"),
  };
}

describe("ArtefactsComponent", () => {
  it("shows a placeholder while the artefacts load, then says none were found", async () => {
    vi.useFakeTimers();
    configureAppTestingModule();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ArtefactsHostComponent);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const list = controller.expectOne((r) => r.url === "/api/artefacts");

    expect(list.request.params.get("project")).toBe("project_aaaa");
    expect(element.querySelector("[data-testid=loading]")).not.toBeNull();

    list.flush([]);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();

    expect(element.querySelector("[data-testid=loading]")).toBeNull();
    expect(element.textContent).toContain("Nothing found.");
    controller.verify();
    fixture.destroy();
  });

  it("shows a listed image artefact from its typed data", async () => {
    vi.useFakeTimers();
    configureAppTestingModule();
    const controller = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ArtefactsHostComponent);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;

    controller
      .expectOne((r) => r.url === "/api/artefacts")
      .flush([artefactPlain()]);
    await vi.advanceTimersByTimeAsync(UI_DELAY);
    fixture.detectChanges();
    const image = element.querySelector<HTMLImageElement>(".artefacts img");

    expect(image.getAttribute("src")).toBe(
      new ImageProxyPipe().transform("https://cdn.test/cover.png", {
        width: 300,
      }),
    );
    expect(image.style.aspectRatio).toBe("640 / 480");
    controller.verify();
    fixture.destroy();
  });

  it("asks for a page of its size, then the page after the last artefact", async () => {
    vi.useFakeTimers();
    const page = await setup(fullPage("cursor_a"));
    const offeredAfterFull = !!page.loadMore();

    page.pager().loadMore();
    const next = page.expectList();
    await page.answer(next, [archive("b", "cursor_b")]);

    expect(offeredAfterFull).toBe(true);
    expect(page.first.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(page.first.request.params.has("cursor")).toBe(false);
    expect(page.first.request.params.get("type")).toBe("image");
    expect(next.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(next.request.params.get("cursor")).toBe("cursor_a");
    expect(next.request.params.get("project")).toBe("project_aaaa");
    expect(page.listed()).toBe(PAGE_SIZE + 1);
    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });

  it("offers no further page after a first one shorter than its size", async () => {
    vi.useFakeTimers();
    const page = await setup([archive("a", "cursor_a")]);

    expect(page.listed()).toBe(1);
    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });

  it("starts the list over from the first page for another filter", async () => {
    vi.useFakeTimers();
    const page = await setup(fullPage("cursor_a"));

    page.fixture.componentInstance.filter.set({
      project: "project_aaaa",
      type: "video",
    });
    page.fixture.detectChanges();
    const filtered = page.expectList();
    await page.answer(filtered, [archive("b", "cursor_b")]);

    expect(filtered.request.params.has("cursor")).toBe(false);
    expect(filtered.request.params.get("type")).toBe("video");
    expect(filtered.request.params.get("limit")).toBe(String(PAGE_SIZE));
    expect(page.listed()).toBe(1);
    expect(page.loadMore()).toBeNull();
    page.controller.verify();
  });
});
