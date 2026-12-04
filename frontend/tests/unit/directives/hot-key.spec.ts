import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { HotKeyDirective } from "src/directives/hot-key.directive";

@Component({
  template: `<footer
    style="width: 100px; height: 20px"
    [hotKey]="'meta+e'"
    (hotKeyPressed)="pressed = pressed + 1"
  ></footer>`,
  standalone: false,
})
class HostComponent {
  pressed = 0;
}

function press(key: string, init: KeyboardEventInit = {}) {
  document.dispatchEvent(new KeyboardEvent("keydown", { key, ...init }));
}

describe("HotKeyDirective", () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      declarations: [HostComponent, HotKeyDirective],
    });
  });

  it("ignores keys pressed before its first check sets the key (#690)", () => {
    const fixture = TestBed.createComponent(HostComponent);

    const early = () => press("e", { metaKey: true });

    expect(early).not.toThrow();
    expect(fixture.componentInstance.pressed).toBe(0);
  });

  it("reports its key once rendered", () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();

    press("e", { metaKey: true });
    press("e");

    expect(fixture.componentInstance.pressed).toBe(1);
  });
});
