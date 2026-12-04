import {
  Directive,
  effect,
  ElementRef,
  inject,
  input,
  output,
  untracked,
} from "@angular/core";

type Config = { left: number; top: number; disabled: boolean };
type Position = { left: number; top: number };

/**
 * Scrolls the host to the stored position and reports where the user scrolls
 * it, unless disabled. A scroll it made itself is not reported.
 */
@Directive({
  selector: "[scrollInside]",
  host: {
    "(scroll)": "onScroll()",
  },
  standalone: false,
})
export class ScrollInsideDirective {
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly config = input.required<Config>({ alias: "scrollInside" });

  private suppressNextScroll = false;

  readonly updated = output<Position>();

  constructor() {
    effect(() => {
      const { left, top } = this.config();
      untracked(() => this.scrollTo(left, top));
    });
  }

  private scrollTo(left: number, top: number) {
    const el = this.hostRef.nativeElement;
    if (el.scrollLeft !== left || el.scrollTop !== top) {
      this.suppressNextScroll = true;
      el.scrollLeft = left;
      el.scrollTop = top;
      requestAnimationFrame(() => (this.suppressNextScroll = false));
    }
  }

  onScroll() {
    if (this.config().disabled || this.suppressNextScroll) {
      return;
    }
    const el = this.hostRef.nativeElement;
    this.updated.emit({ left: el.scrollLeft, top: el.scrollTop });
  }
}
