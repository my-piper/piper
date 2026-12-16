import { HttpTestingController } from "@angular/common/http/testing";
import { ChangeDetectionStrategy, Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { ArtefactsComponent } from "src/app/artefacts/artefacts.component";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { artefactPlain } from "../fixtures/plain";
import { configureAppTestingModule } from "../helpers/editor";

const UI_DELAY = 250;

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
});
