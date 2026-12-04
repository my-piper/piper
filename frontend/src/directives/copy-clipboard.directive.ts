import {
  Directive,
  ElementRef,
  HostListener,
  Renderer2,
  input,
} from "@angular/core";

const ENABLE_TIMEOUT = 1000;

@Directive({
  selector: "[copyToClipboard]",
  standalone: false,
})
export class CopyToClipboardDirective {
  readonly text = input<string>(undefined, { alias: "copyToClipboard" });

  constructor(
    private el: ElementRef,
    private renderer: Renderer2,
  ) {}

  @HostListener("click")
  onClick() {
    navigator.clipboard.writeText(this.text());
    this.renderer.setProperty(this.el.nativeElement, "disabled", true);
    setTimeout(() => {
      this.renderer.setProperty(this.el.nativeElement, "disabled", false);
    }, ENABLE_TIMEOUT);
  }
}
