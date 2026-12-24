import { TestBed } from "@angular/core/testing";
import { onTestFinished } from "vitest";
import { page } from "vitest/browser";
import { ActivatedRoute } from "@angular/router";
import { of } from "rxjs";
import { PipelineReadmeComponent } from "src/app/pipeline-readme/pipeline-readme.component";
import { projectAPlain, userPlain } from "../fixtures/plain";
import { projectWith } from "../fixtures/models";
import { seedAuthorization } from "../helpers/config";
import { configureAppTestingModule } from "../helpers/editor";
import { bindRouteData } from "../helpers/component";

describe("PipelineReadmeComponent", () => {
  function render(tags: string[], readme?: string): HTMLElement {
    seedAuthorization(userPlain("owner"));
    configureAppTestingModule();
    const base = projectAPlain();
    const project = projectWith({
      ...(base["pipeline"] as object),
      tags,
      ...(readme === undefined ? {} : { readme }),
    });
    TestBed.overrideProvider(ActivatedRoute, {
      useValue: { data: of({ project }) },
    });
    const fixture = TestBed.createComponent(PipelineReadmeComponent);
    bindRouteData(fixture, TestBed.inject(ActivatedRoute).data);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it("links each tag chip, as typed, to the projects filtered by it", () => {
    const element = render(["image", "", "en=Video;de=Film"]);

    const chips = Array.from(
      element.querySelectorAll<HTMLAnchorElement>("a[tuiChip]"),
    );
    expect(chips.map((c) => c.textContent.trim())).toEqual([
      "image",
      "en=Video;de=Film",
    ]);
    expect(chips.map((c) => c.getAttribute("href"))).toEqual([
      "/projects?tag=image",
      "/projects?tag=en%3DVideo;de%3DFilm",
    ]);
  });

  it("shows no chips for a pipeline without tags", () => {
    const element = render([]);

    expect(element.querySelector(".tags")).toBeNull();
  });

  /** The README's two columns once rendered, at a viewport `width` wide. */
  async function columns(width: number) {
    const before = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(width, 800);
    onTestFinished(() => page.viewport(before.width, before.height));
    const element = render(
      [],
      '<div class="row"><div class="col-4">A</div><div class="col-8">B</div></div>',
    );

    const cols = await vi.waitFor(() => {
      const found = element.querySelectorAll<HTMLElement>(".readme .row > div");
      expect(found).toHaveLength(2);
      return Array.from(found);
    });
    return cols.map((c) => c.getBoundingClientRect());
  }

  it("lays out the README's 12-column grid side by side", async () => {
    const [narrow, wide] = await columns(1024);

    expect(narrow.top).toBe(wide.top);
    expect(wide.width / narrow.width).toBeCloseTo(2, 0);
  });

  it("stacks the README's columns below tablet width", async () => {
    const [first, second] = await columns(400);

    expect(second.top).toBeGreaterThan(first.top);
    expect(second.width).toBe(first.width);
  });
});
