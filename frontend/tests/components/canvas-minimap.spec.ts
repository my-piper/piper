import { TestBed } from "@angular/core/testing";
import { CanvasMinimapComponent } from "src/app/canvas-minimap/canvas-minimap.component";
import { Pipeline } from "src/models/pipeline";
import { toInstance } from "src/utils/models";
import {
  frameAround,
  groupMembers,
  GROUP_BAR,
  GROUP_PADDING,
} from "src/utils/groups";
import { ioBox, toMap } from "src/utils/minimap";
import { nodeBox } from "src/utils/node-layout";
import { useZonelessChangeDetection } from "../helpers/zoneless";

function pipeline() {
  return toInstance(
    {
      nodes: {
        a: {
          _id: "a",
          title: "A",
          arrange: { x: 0, y: 0 },
          inputs: {},
          outputs: {},
        },
        b: {
          _id: "b",
          title: "B",
          arrange: { x: 900, y: 500, w: 300, color: "violet" },
          inputs: {},
          outputs: {},
        },
      },
      inputs: {
        prompt: { title: "Prompt", type: "string", arrange: { x: -40, y: 60 } },
      },
      outputs: {
        image: { title: "Image", type: "image", arrange: { x: 1300, y: 560 } },
      },
      layout: {
        left: 0,
        top: 0,
        zoom: 1,
        groups: {
          g: { title: "G", color: "blue", x: -20, y: -40, w: 300, h: 200 },
        },
      },
    },
    Pipeline,
  );
}

describe("CanvasMinimapComponent", () => {
  useZonelessChangeDetection();

  function render(view = { x: 0, y: 0, w: 800, h: 400 }) {
    const fixture = TestBed.createComponent(CanvasMinimapComponent);
    fixture.componentRef.setInput("pipeline", pipeline());
    fixture.componentRef.setInput("view", view);
    fixture.detectChanges();
    return fixture;
  }

  it("draws the nodes, the groups and the visible area", () => {
    const fixture = render();
    const element = fixture.nativeElement as HTMLElement;

    const nodes = element.querySelectorAll(".mm-node");
    const group = element.querySelector<HTMLElement>(".mm-group");
    const view = element.querySelector<HTMLElement>(".mm-view");

    expect(nodes.length).toBe(2);
    expect(Array.from(nodes).map((n) => n.getAttribute("data-color"))).toEqual([
      null,
      "violet",
    ]);
    expect(group.dataset["color"]).toBe("blue");
    expect(parseFloat(view.style.width)).toBeGreaterThan(0);
    expect(element.querySelector<HTMLElement>(".map").style.width).toBe(
      "220px",
    );
  });

  it("redraws a node the canvas moved in place once it counts the change", async () => {
    const fixture = render();
    const element = fixture.nativeElement as HTMLElement;
    const drawn = () =>
      element.querySelector<HTMLElement>('[data-minimap-node="b"]').style.left;
    const before = drawn();

    fixture.componentInstance.pipeline().nodes.get("b").arrange.x += 400;
    await fixture.whenStable();
    const unchanged = drawn();
    fixture.componentRef.setInput("changes", 1);
    await fixture.whenStable();

    expect(unchanged).toBe(before);
    expect(drawn()).not.toBe(before);
  });

  it("draws the pipeline inputs and outputs at their mapped boxes", () => {
    const fixture = render();
    const element = fixture.nativeElement as HTMLElement;
    const frame = fixture.componentInstance.drawing().frame;

    const input = element.querySelector<HTMLElement>(
      '[data-minimap-io="input:prompt"]',
    );
    const output = element.querySelector<HTMLElement>(
      '[data-minimap-io="output:image"]',
    );

    const expected = toMap(ioBox("input", { x: -40, y: 60 }), frame);
    expect(parseFloat(input.style.left)).toBeCloseTo(expected.x, 1);
    expect(parseFloat(input.style.top)).toBeCloseTo(expected.y, 1);
    expect(parseFloat(input.style.width)).toBeCloseTo(expected.w, 1);
    expect(input.dataset["kind"]).toBe("input");
    expect(output.dataset["kind"]).toBe("output");
  });

  it("frames the inputs and outputs, so one far off stays on the map", () => {
    const fixture = render();
    const frame = fixture.componentInstance.drawing().frame;

    const input = toMap(ioBox("input", { x: -40, y: 60 }), frame);
    const output = toMap(ioBox("output", { x: 1300, y: 560 }), frame);

    expect(input.x).toBeGreaterThanOrEqual(0);
    expect(output.x + output.w).toBeLessThanOrEqual(220);
  });

  it("asks to centre the view on the clicked canvas point", () => {
    const fixture = render();
    const element = fixture.nativeElement as HTMLElement;
    const centers: { x: number; y: number }[] = [];
    fixture.componentInstance.centerAt.subscribe((p) => centers.push(p));
    const frame = fixture.componentInstance.drawing().frame;
    const target = toMap({ x: 600, y: 300, w: 0, h: 0 }, frame);
    const map = element.querySelector<HTMLElement>(".map");
    const rect = element.getBoundingClientRect();

    map.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerId: 1,
        clientX: rect.left + target.x,
        clientY: rect.top + target.y,
      }),
    );

    expect(centers.length).toBe(1);
    expect(centers[0].x).toBeCloseTo(600, 0);
    expect(centers[0].y).toBeCloseTo(300, 0);
  });

  it("frames the view too, so the outline never leaves the map", () => {
    const view = { x: 3000, y: 2000, w: 800, h: 400 };
    const fixture = render(view);

    const frame = fixture.componentInstance.drawing().frame;
    const box = toMap(view, frame);

    expect(box.x + box.w).toBeLessThanOrEqual(220);
    expect(box.y + box.h).toBeLessThanOrEqual(140);
  });

  it("draws a node at the same box groups frame and hold it by", () => {
    const fixture = render();
    const element = fixture.nativeElement as HTMLElement;
    const p = fixture.componentInstance.pipeline();
    const b = p.nodes.get("b");
    const frame = fixture.componentInstance.drawing().frame;

    const box = nodeBox(b);
    const group = frameAround([box]);
    const drawn = element.querySelector<HTMLElement>('[data-minimap-node="b"]');

    const mapped = toMap(box, frame);
    expect(parseFloat(drawn.style.left)).toBeCloseTo(mapped.x, 1);
    expect(parseFloat(drawn.style.top)).toBeCloseTo(mapped.y, 1);
    expect(parseFloat(drawn.style.width)).toBeCloseTo(mapped.w, 1);
    expect(parseFloat(drawn.style.height)).toBeCloseTo(mapped.h, 1);
    expect(group).toEqual({
      x: box.x - GROUP_PADDING,
      y: box.y - GROUP_PADDING - GROUP_BAR,
      w: box.w + GROUP_PADDING * 2,
      h: box.h + GROUP_PADDING * 2 + GROUP_BAR,
    });
    expect(groupMembers(p, { title: "G", ...group })).toEqual(["b"]);
  });
});
