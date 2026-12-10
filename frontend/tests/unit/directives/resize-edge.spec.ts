import { ChangeDetectionStrategy, Component } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import {
  ResizeEdgeDirective,
  RowsChange,
  SizeChange,
  WidthChange,
} from "src/directives/resize-edge.directive";

function pointer(
  target: EventTarget,
  type: "pointerdown" | "pointermove" | "pointerup",
  clientX: number,
  clientY = 0,
) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
      button: 0,
      pointerId: 1,
    }),
  );
}

describe("ResizeEdgeDirective", () => {
  @Component({
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [ResizeEdgeDirective],
    template: `<div
      class="pane"
      [style.transform]="'scale(' + zoom + ')'"
      style="position: absolute; left: 0; top: 0; transform-origin: 0 0"
    >
      <div
        class="box"
        style="position: relative; width: 300px; height: 40px"
        (mousedown)="parentEvents.push('mousedown')"
        (click)="parentEvents.push('click')"
      >
        <div class="editor" style="height: 120px"></div>
        <span
          class="handle"
          [appResizeEdge]="edge"
          resizeBox=".box"
          [resizeHeightOf]="heightOf"
          [resizeFrom]="from"
          [resizeHeightFrom]="heightFrom"
          (widthChange)="changes.push($event)"
          (sizeChange)="sizes.push($event)"
          (rowsChange)="rows.push($event)"
          (widthReset)="resets = resets + 1"
        ></span>
      </div>
    </div>`,
  })
  class HostComponent {
    edge: "left" | "right" | "bottom-right" | "bottom" = "right";
    heightOf: string | undefined = ".editor";
    zoom = 1;
    from: number | undefined;
    heightFrom: number | undefined;
    changes: WidthChange[] = [];
    sizes: SizeChange[] = [];
    rows: RowsChange[] = [];
    resets = 0;
    parentEvents: string[] = [];
  }

  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let handle: HTMLElement;

  function render(changes: Partial<HostComponent> = {}) {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    Object.assign(host, changes);
    fixture.detectChanges();
    handle = fixture.nativeElement.querySelector(".handle");
  }

  function drag(from: number, to: number) {
    pointer(handle, "pointerdown", from);
    pointer(handle, "pointermove", to);
    pointer(handle, "pointerup", to);
  }

  it("measures the box and emits the snapped width while dragging and on release", () => {
    render();

    pointer(handle, "pointerdown", 100);
    pointer(handle, "pointermove", 147);
    pointer(handle, "pointermove", 149);
    pointer(handle, "pointerup", 149);

    expect(host.changes).toEqual([
      { width: 340, done: false },
      { width: 340, done: true },
    ]);
  });

  it("grows the box as a left edge moves left", () => {
    render({ edge: "left" });

    drag(100, 40);

    expect(host.changes.at(-1)).toEqual({ width: 360, done: true });
  });

  it("starts from the given width instead of the measured one", () => {
    render({ from: 200 });

    drag(100, 140);

    expect(host.changes.at(-1)).toEqual({ width: 240, done: true });
  });

  it("divides the pointer's travel by the canvas zoom", () => {
    render({ zoom: 2 });

    drag(100, 180);

    expect(host.changes.at(-1)).toEqual({ width: 340, done: true });
  });

  it("holds the width to 160–640", () => {
    render();

    drag(100, -1000);
    const narrow = host.changes.at(-1);
    drag(100, 2000);

    expect([narrow.width, host.changes.at(-1).width]).toEqual([160, 640]);
  });

  it("emits nothing for a press without a move", () => {
    render();

    drag(100, 100);

    expect(host.changes).toEqual([]);
  });

  describe("a bottom-right corner (#839)", () => {
    function dragCorner(to: [number, number]) {
      pointer(handle, "pointerdown", 100, 100);
      pointer(handle, "pointermove", ...to);
      pointer(handle, "pointerup", ...to);
    }

    it("emits the width, the measured element's snapped height and the growth", () => {
      render({ edge: "bottom-right" });

      dragCorner([160, 149]);

      expect([host.sizes.at(-1), host.changes]).toEqual([
        { width: 360, height: 160, done: true, grown: { x: 60, y: 40 } },
        [],
      ]);
    });

    it("starts from the given height and divides the travel by the zoom", () => {
      render({ edge: "bottom-right", heightFrom: 200, zoom: 2 });

      dragCorner([100, 300]);

      expect(host.sizes.at(-1)).toEqual({
        width: 300,
        height: 300,
        done: true,
        grown: { x: 0, y: 100 },
      });
    });

    it("holds the height to 80–800", () => {
      render({ edge: "bottom-right" });

      dragCorner([100, -1000]);
      const low = host.sizes.at(-1);
      dragCorner([100, 3000]);

      expect([low.height, host.sizes.at(-1).height]).toEqual([80, 800]);
    });

    it("emits on a move down alone", () => {
      render({ edge: "bottom-right" });

      dragCorner([100, 140]);

      expect(host.sizes.at(-1)).toEqual({
        width: 300,
        height: 160,
        done: true,
        grown: { x: 0, y: 40 },
      });
    });

    it("counts the box's growth drawn after a width, as an image preview's", () => {
      render({ edge: "bottom-right", heightOf: undefined });
      const box = (
        fixture.nativeElement as HTMLElement
      ).querySelector<HTMLElement>(".box");

      pointer(handle, "pointerdown", 100, 100);
      pointer(handle, "pointermove", 160, 100);
      box.style.height = "70px";
      pointer(handle, "pointerup", 160, 100);

      expect(host.sizes).toEqual([
        { width: 360, height: null, done: false, grown: { x: 60, y: 0 } },
        { width: 360, height: null, done: true, grown: { x: 60, y: 30 } },
      ]);
    });

    it("sets the width alone without an element to set the height of", () => {
      render({ edge: "bottom-right", heightOf: undefined });

      dragCorner([140, 100]);
      const across = host.sizes.at(-1);
      host.sizes = [];
      dragCorner([100, 300]);

      expect([across, host.sizes]).toEqual([
        { width: 340, height: null, done: true, grown: { x: 40, y: 0 } },
        [],
      ]);
    });
  });

  describe("a bottom edge (#670)", () => {
    function dragDown(from: number, to: number, x = 100) {
      pointer(handle, "pointerdown", 100, from);
      pointer(handle, "pointermove", x, to);
      pointer(handle, "pointerup", x, to);
    }

    it("emits the box's height in whole node rows from the given height", () => {
      render({ edge: "bottom", heightFrom: 66 });

      pointer(handle, "pointerdown", 100, 100);
      pointer(handle, "pointermove", 100, 140);
      pointer(handle, "pointermove", 100, 144);
      pointer(handle, "pointerup", 100, 144);

      expect([host.rows, host.changes, host.sizes]).toEqual([
        [
          { rows: 5, done: false },
          { rows: 5, done: true },
        ],
        [],
        [],
      ]);
    });

    it("measures the sized element and divides the travel by the zoom", () => {
      render({ edge: "bottom", zoom: 2 });

      dragDown(100, 188);

      // 120px editor + 44px of canvas travel: 164px, seven rows of 22.
      expect(host.rows.at(-1)).toEqual({ rows: 7, done: true });
    });

    it("holds the rows to 3–30", () => {
      render({ edge: "bottom", heightFrom: 66 });

      dragDown(100, -1000);
      const low = host.rows.at(-1);
      dragDown(100, 3000);

      expect([low.rows, host.rows.at(-1).rows]).toEqual([3, 30]);
    });

    it("ignores a sideways move", () => {
      render({ edge: "bottom", heightFrom: 66 });

      dragDown(100, 100, 300);

      expect(host.rows).toEqual([]);
    });
  });

  it("asks for the default width on a double-click", () => {
    render();

    handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));

    expect(host.resets).toBe(1);
  });

  it("keeps the box's own mousedown and click from seeing the handle", () => {
    render();

    handle.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    handle.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(host.parentEvents).toEqual([]);
  });
});
