import { TestBed } from "@angular/core/testing";
import { PipelineInputComponent } from "src/app/pipeline-input/pipeline-input.component";
import { PipelineInput } from "src/models/pipeline";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { toInstance } from "src/utils/models";
import { projectA } from "../fixtures/models";
import { configureAppTestingModule } from "../helpers/editor";

/**
 * The bounds of a single-line field, from pipeline-input.component.scss.
 * Specs run without the global styles (Taiga's theme and fonts), so whether
 * a value fits its field in the real build is checked by the browser workflow
 * tests/browser/canvas-inputs.spec.ts.
 */
const FIELD_MIN_WIDTH = 200;
const FIELD_MAX_WIDTH = 300;
/** An option wider than the minimum field, narrower than the maximum. */
const LONG = "Cinematic portrait lighting";

describe("PipelineInputComponent", () => {
  let project: Project;

  /**
   * Renders a canvas input node. It is absolutely positioned, as on the
   * canvas, so it shrinks to its content.
   */
  function render(id: string, input: object): HTMLElement {
    project.pipeline.inputs.set(id, toInstance(input, PipelineInput));
    const fixture = TestBed.createComponent(PipelineInputComponent);
    for (const [name, value] of Object.entries({
      id,
      input: project.pipeline.inputs.get(id),
      project,
      launchRequest: project.launchRequest,
    })) {
      fixture.componentRef.setInput(name, value);
    }
    const element: HTMLElement = fixture.nativeElement;
    element.style.position = "absolute";
    fixture.detectChanges();
    return element;
  }

  function field(node: HTMLElement): HTMLElement {
    return node.querySelector("tui-textfield");
  }

  function width(element: HTMLElement): number {
    return element.getBoundingClientRect().width;
  }

  /** The width of `text` in the element's font. */
  function textWidth(element: HTMLElement, text: string): number {
    const context = document.createElement("canvas").getContext("2d");
    context.font = getComputedStyle(element).font;
    return context.measureText(text).width;
  }

  /** The element's width inside its padding: where its text goes. */
  function contentWidth(element: HTMLElement): number {
    const style = getComputedStyle(element);
    return (
      element.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight)
    );
  }

  function stringInput(options: object): object {
    return {
      title: "Style",
      type: "string",
      flows: {},
      arrange: { x: 0, y: 0 },
      ...options,
    };
  }

  /** Configures TestBed; `nativeSelect` for the specs rendering a select. */
  function setup(nativeSelect: boolean) {
    configureAppTestingModule([], { nativeSelect });
    project = projectA();
    TestBed.inject(ProjectManager).project = project;
  }

  it("sizes a select to its longest option, not to the selected one", () => {
    setup(true);
    const short = render(
      "short",
      stringInput({ enum: ["a", "b"], default: "a" }),
    );
    const long = render(
      "long",
      stringInput({ enum: ["a", LONG], default: "a" }),
    );

    const shortWidth = width(short);
    const longWidth = width(long);

    expect(longWidth).toBeGreaterThan(shortWidth);
  });

  it("shows the longest option without cutting it off", () => {
    setup(true);
    const node = render(
      "style",
      stringInput({
        enum: ["a", LONG],
        default: LONG,
      }),
    );

    const select = node.querySelector("select");

    expect(textWidth(select, LONG)).toBeLessThanOrEqual(contentWidth(select));
  });

  it("sizes a freeform input to its longest suggestion", () => {
    setup(false);
    const node = render(
      "endpoint",
      stringInput({
        enum: ["image-to-video", "text-to-video-with-audio-and-subtitles"],
        freeform: true,
      }),
    );

    const fieldWidth = width(field(node));

    expect(fieldWidth).toBeGreaterThan(FIELD_MIN_WIDTH);
  });

  it("caps a field with a very long option", () => {
    setup(true);
    const node = render(
      "style",
      stringInput({ enum: ["a", "Cinematic ".repeat(20).trim()] }),
    );

    const fieldWidth = width(field(node));

    expect(fieldWidth).toBeLessThanOrEqual(FIELD_MAX_WIDTH);
    expect(fieldWidth).toBeGreaterThan(FIELD_MAX_WIDTH - 1);
  });

  it("keeps a plain text input at the minimum width for a long value", () => {
    setup(false);
    const node = render(
      "topic",
      stringInput({ default: "A very long default value for the topic" }),
    );

    const fieldWidth = width(field(node));

    expect(fieldWidth).toBe(FIELD_MIN_WIDTH);
  });

  it("gives a number input the minimum field width", () => {
    setup(false);
    const node = render("steps", {
      title: "Steps",
      type: "integer",
      default: 30,
      flows: {},
      arrange: { x: 0, y: 0 },
    });

    const fieldWidth = width(field(node));

    expect(fieldWidth).toBe(FIELD_MIN_WIDTH);
  });

  describe("narrowest width by type (#857)", () => {
    /** Drags the grip of a resizable input left by `dx` and returns the widths it emitted. */
    function dragGrip(input: object, dx: number): (number | null)[] {
      project.pipeline.inputs.set("in", toInstance(input, PipelineInput));
      const fixture = TestBed.createComponent(PipelineInputComponent);
      for (const [name, value] of Object.entries({
        id: "in",
        input: project.pipeline.inputs.get("in"),
        project,
        launchRequest: project.launchRequest,
        resizable: true,
      })) {
        fixture.componentRef.setInput(name, value);
      }
      const widths: (number | null)[] = [];
      fixture.componentInstance.sizeChange.subscribe(({ width }) =>
        widths.push(width),
      );
      fixture.detectChanges();
      const grip = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="input-resize-corner"]',
      );
      for (const [type, clientX] of [
        ["pointerdown", 500],
        ["pointermove", 500 - dx],
        ["pointerup", 500 - dx],
      ] as const) {
        grip.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX,
            button: 0,
            pointerId: 1,
          }),
        );
      }
      return widths;
    }

    it("lets a boolean input's grip go down to 120", () => {
      setup(false);
      const input = stringInput({
        type: "boolean",
        arrange: { x: 0, y: 0, w: 300 },
      });

      const widths = dragGrip(input, 1000);

      expect(widths.at(-1)).toBe(120);
    });

    it("holds a text input's grip at 160", () => {
      setup(false);
      const input = stringInput({ arrange: { x: 0, y: 0, w: 300 } });

      const widths = dragGrip(input, 1000);

      expect(widths.at(-1)).toBe(160);
    });

    it("shows a sized input's full title as its tooltip", () => {
      setup(false);
      const input = stringInput({
        type: "boolean",
        arrange: { x: 0, y: 0, w: 120 },
      });
      const plain = stringInput({ type: "boolean" });

      const sized = render("sized", input).querySelector(".title");
      const natural = render("natural", plain).querySelector(".title");

      expect(sized.getAttribute("title")).toBe("Style");
      expect(natural.hasAttribute("title")).toBe(false);
    });
  });
});
