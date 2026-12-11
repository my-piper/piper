import {
  Directive,
  ElementRef,
  OnInit,
  input,
  output,
  inject,
} from "@angular/core";

@Directive({
  selector: "[hotKey]",
  host: {
    "(document:keydown)": "handleKeyDown($event)",
  },
})
export class HotKeyDirective implements OnInit {
  readonly hotKey = input.required<string>();

  readonly hotKeyPressed = output<void>();

  /**
   * The document listener is bound when the directive is created, but without
   * zone.js its view's first check, which sets `hotKey`, can come after a key
   * is pressed; reading the required input before then throws NG0950.
   */
  private ready = false;

  private readonly el = inject(ElementRef);

  ngOnInit() {
    this.ready = true;
  }

  handleKeyDown(event: KeyboardEvent) {
    if (!this.ready || !this.isElementVisible()) {
      return;
    }

    for (const key of this.hotKey().split("+")) {
      if (key === "meta") {
        if (!event.metaKey) {
          return;
        }
      } else if (key === "ctrl") {
        if (!event.ctrlKey) {
          return;
        }
      } else if (key === "shift") {
        if (!event.shiftKey) {
          return;
        }
      } else if (key === "alt") {
        if (!event.altKey) {
          return;
        }
      } else if (event.key.toLowerCase() !== key.toLowerCase()) {
        return;
      }
    }

    this.hotKeyPressed.emit();
  }

  private isElementVisible(): boolean {
    const element = this.el.nativeElement as HTMLElement;
    return !!(
      element.offsetWidth ||
      element.offsetHeight ||
      element.getClientRects().length
    );
  }
}
