import { ChangeDetectionStrategy, Component } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import {
  ResizeEdgeDirective,
  WidthChange,
} from "src/directives/resize-edge.directive";

function pointer(
  target: EventTarget,
  type: "pointerdown" | "pointermove" | "pointerup",
  clientX: number,
) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX,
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
        <span
          class="handle"
          [appResizeEdge]="edge"
          resizeBox=".box"
          [resizeFrom]="from"
          (widthChange)="changes.push($event)"
          (widthReset)="resets = resets + 1"
        ></span>
      </div>
    </div>`,
  })
  class HostComponent {
    edge: "left" | "right" = "right";
    zoom = 1;
    from: number | undefined;
    changes: WidthChange[] = [];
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
