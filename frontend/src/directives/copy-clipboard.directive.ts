import { Directive, ElementRef, Renderer2, input, inject } from "@angular/core";

const ENABLE_TIMEOUT = 1000;

@Directive({
  selector: "[copyToClipboard]",
  host: {
    "(click)": "onClick()",
  },
})
export class CopyToClipboardDirective {
  private readonly el = inject(ElementRef);
  private readonly renderer = inject(Renderer2);

  readonly text = input<string>(undefined, { alias: "copyToClipboard" });

  onClick() {
    navigator.clipboard.writeText(this.text());
    this.renderer.setProperty(this.el.nativeElement, "disabled", true);
    setTimeout(() => {
      this.renderer.setProperty(this.el.nativeElement, "disabled", false);
    }, ENABLE_TIMEOUT);
  }
}
