import { TestBed } from "@angular/core/testing";
import { PipelineOutputComponent } from "src/app/pipeline-output/pipeline-output.component";
import { PipelineOutput } from "src/models/pipeline";
import { ProjectManager } from "src/services/project.manager";
import { toInstance } from "src/utils/models";
import { projectA } from "../fixtures/models";
import { configureAppTestingModule } from "../helpers/editor";

describe("PipelineOutputComponent", () => {
  function output(options: object): PipelineOutput {
    return toInstance(
      { title: "Result", type: "image", arrange: { x: 0, y: 0 }, ...options },
      PipelineOutput,
    );
  }

  function render(model: PipelineOutput, resizable = false) {
    configureAppTestingModule();
    TestBed.inject(ProjectManager).project = projectA();
    const fixture = TestBed.createComponent(PipelineOutputComponent);
    fixture.componentRef.setInput("id", "result");
    fixture.componentRef.setInput("output", model);
    fixture.componentRef.setInput("resizable", resizable);
    fixture.detectChanges();
    return fixture;
  }

  /** Drags the output's grip left by `dx` and returns the widths it emitted. */
  function dragGrip(model: PipelineOutput, dx: number): (number | null)[] {
    const fixture = render(model, true);
    const widths: (number | null)[] = [];
    fixture.componentInstance.widthChange.subscribe(({ width }) =>
      widths.push(width),
    );
    const grip = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="output-resize-corner"]',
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

  it("lets the grip go down to 128 (#870, #876, #1133)", () => {
    const model = output({ arrange: { x: 0, y: 0, w: 300 } });

    const widths = dragGrip(model, 1000);

    expect(widths.at(-1)).toBe(128);
  });

  it("shows a sized output's full title as its tooltip (#870)", () => {
    const sized = output({ arrange: { x: 0, y: 0, w: 120 } });
    const plain = output({});

    const sizedLabel = render(sized).nativeElement.querySelector("label");
    TestBed.resetTestingModule();
    const plainLabel = render(plain).nativeElement.querySelector("label");

    expect(sizedLabel.getAttribute("title")).toBe("Result");
    expect(plainLabel.hasAttribute("title")).toBe(false);
  });
});
