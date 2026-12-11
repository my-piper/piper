import {
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  OnInit,
} from "@angular/core";

@Directive({ selector: "[autoScroll]" })
export class AutoScrollDirective implements OnInit {
  private readonly destroyRef = inject(DestroyRef);

  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);

  ngOnInit() {
    const el = this.hostRef.nativeElement;
    const observer = new MutationObserver(
      () => (el.scrollTop = el.scrollHeight),
    );

    observer.observe(el, { childList: true, subtree: true });
    this.destroyRef.onDestroy(() => observer.disconnect());
    el.scrollTop = el.scrollHeight;
  }
}
