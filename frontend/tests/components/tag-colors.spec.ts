import { provideHttpClient } from "@angular/common/http";
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { TagColorsComponent } from "src/app/tag-colors/tag-colors.component";
import { Languages } from "src/enums/languages";
import { CURRENT_LANGUAGE } from "src/providers/current-language";
import { provideTestConfig } from "../helpers/config";
import { expectConsoleError } from "../helpers/console";

const COLORS_URL = "/api/projects/tags/colors";

/**
 * The tag colour picker (#859): Automatic shows the tag's automatic colour,
 * the chosen option carries a check, a save shows a spinner on the option
 * being saved, and each tag's options are one radio group.
 */
async function render(tags: string[], colors: object[] = []) {
  await TestBed.configureTestingModule({
    imports: [TagColorsComponent],
    providers: [
      provideTestConfig(),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: CURRENT_LANGUAGE, useValue: Languages.en },
    ],
  }).compileComponents();
  const controller = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(TagColorsComponent);
  fixture.componentRef.setInput("tags", tags);
  fixture.detectChanges();
  TestBed.tick();
  controller.expectOne(COLORS_URL).flush(colors);
  await fixture.whenStable();
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;

  const group = (tag: string) =>
    element.querySelector<HTMLElement>(
      `[role="radiogroup"][aria-label="${tag}"]`,
    );
  const options = (tag: string) =>
    Array.from(group(tag).querySelectorAll<HTMLButtonElement>("[role=radio]"));

  return {
    fixture,
    element,
    controller,
    group,
    options,
    automatic: (tag: string) =>
      group(tag).querySelector<HTMLButtonElement>("button.automatic"),
    swatch: (tag: string, color: string) =>
      group(tag).querySelector<HTMLButtonElement>(
        `[data-tag-color="${color}"]`,
      ),
    chip: (tag: string) =>
      group(tag).parentElement.querySelector<HTMLElement>("[tuiChip]"),
    expectPut(): TestRequest {
      return controller.expectOne(
        (r) => r.method === "PUT" && r.url === COLORS_URL,
      );
    },
    press(tag: string, key: string) {
      const checked = group(tag).querySelector<HTMLElement>(
        '[aria-checked="true"]',
      );
      checked.focus();
      checked.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
      fixture.detectChanges();
    },
  };
}

const checked = (options: HTMLButtonElement[]) =>
  options.map((o) => o.getAttribute("aria-checked") === "true");
const tabStops = (options: HTMLButtonElement[]) =>
  options.filter((o) => o.tabIndex === 0);

describe("TagColorsComponent", () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  it("fills Automatic with the tag's automatic colour", async () => {
    const { automatic, chip } = await render(["image", "video"]);

    const color = (e: HTMLElement) =>
      e.style.getPropertyValue("--app-tag-color");

    expect(color(automatic("image"))).not.toBe("");
    expect(color(automatic("image"))).toBe(color(chip("image")));
    expect(color(automatic("image"))).not.toBe(color(automatic("video")));
  });

  it("checks the chosen option, the only Tab stop of its row", async () => {
    const { options, swatch, automatic } = await render(
      ["image", "video"],
      [{ tag: "image", color: "teal" }],
    );

    const image = options("image");
    const video = options("video");

    expect(image).toHaveLength(13);
    expect(checked(image).filter(Boolean)).toHaveLength(1);
    expect(swatch("image", "teal").getAttribute("aria-checked")).toBe("true");
    expect(swatch("image", "teal").querySelector("tui-icon")).not.toBeNull();
    expect(tabStops(image)).toEqual([swatch("image", "teal")]);
    expect(automatic("video").getAttribute("aria-checked")).toBe("true");
    expect(tabStops(video)).toEqual([automatic("video")]);
  });

  it("names every option", async () => {
    const { options } = await render(["image"]);

    expect(options("image").map((o) => o.getAttribute("aria-label"))).toEqual([
      "Automatic",
      "Red",
      "Orange",
      "Amber",
      "Yellow",
      "Lime",
      "Green",
      "Teal",
      "Cyan",
      "Blue",
      "Indigo",
      "Violet",
      "Pink",
    ]);
  });

  it("shows a spinner on the colour being saved and holds the row", async () => {
    const { fixture, group, swatch, expectPut } = await render(["image"]);

    swatch("image", "blue").click();
    fixture.detectChanges();
    const put = expectPut();
    swatch("image", "red").click();
    fixture.detectChanges();

    expect(swatch("image", "blue").querySelector(".spinner")).not.toBeNull();
    expect(group("image").getAttribute("aria-busy")).toBe("true");
    expect(swatch("image", "red").getAttribute("aria-disabled")).toBe("true");
    // the click on red while blue saves sends nothing (verify in afterEach)

    put.flush({ tag: "image", color: "blue" });
    fixture.detectChanges();

    expect(put.request.body).toEqual({ tag: "image", color: "blue" });
    expect(group("image").querySelector(".spinner")).toBeNull();
    expect(group("image").getAttribute("aria-busy")).toBe("false");
    expect(swatch("image", "blue").getAttribute("aria-checked")).toBe("true");
  });

  it("moves and picks with the arrow keys", async () => {
    const { fixture, press, swatch, automatic, expectPut } = await render([
      "image",
    ]);

    press("image", "ArrowRight");
    const right = expectPut();
    right.flush({ tag: "image", color: "red" });
    fixture.detectChanges();

    expect(right.request.body).toEqual({ tag: "image", color: "red" });
    expect(document.activeElement).toBe(swatch("image", "red"));

    press("image", "ArrowLeft");
    const left = expectPut();
    left.flush({ tag: "image", color: null });
    fixture.detectChanges();

    expect(left.request.body).toEqual({ tag: "image", color: null });
    expect(document.activeElement).toBe(automatic("image"));

    press("image", "ArrowUp");
    const wrapped = expectPut();
    wrapped.flush({ tag: "image", color: "pink" });
    fixture.detectChanges();

    expect(wrapped.request.body).toEqual({ tag: "image", color: "pink" });
    expect(document.activeElement).toBe(swatch("image", "pink"));
  });

  it("shows a failed save and lets the row be picked again", async () => {
    const { fixture, element, group, swatch, expectPut } = await render([
      "image",
    ]);
    expectConsoleError("Process HTTP error 403");

    swatch("image", "blue").click();
    expectPut().flush(
      { message: "Only editors set tag colours" },
      { status: 403, statusText: "Forbidden" },
    );
    fixture.detectChanges();

    expect(element.querySelector("tui-error")).not.toBeNull();
    expect(group("image").getAttribute("aria-busy")).toBe("false");
    expect(swatch("image", "blue").getAttribute("aria-checked")).toBe("false");

    swatch("image", "blue").click();
    expectPut().flush({ tag: "image", color: "blue" });
  });
});
