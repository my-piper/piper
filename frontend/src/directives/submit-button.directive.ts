import { Directive, ElementRef, Renderer2, inject } from "@angular/core";

const ENABLE_TIMEOUT = 1000;

@Directive({
  selector: "[submitButton]",
  host: {
    "(click)": "onClick()",
  },
})
export class SubmitButtonDirective {
  private readonly el = inject(ElementRef);
  private readonly renderer = inject(Renderer2);

  onClick() {
    this.renderer.setProperty(this.el.nativeElement, "disabled", true);
    setTimeout(() => {
      this.renderer.setProperty(this.el.nativeElement, "disabled", false);
    }, ENABLE_TIMEOUT);
  }
}
