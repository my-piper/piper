import { Directive, ElementRef, Renderer2 } from "@angular/core";

const ENABLE_TIMEOUT = 1000;

@Directive({
  selector: "[submitButton]",
  host: {
    "(click)": "onClick()",
  },
  standalone: false,
})
export class SubmitButtonDirective {
  constructor(
    private el: ElementRef,
    private renderer: Renderer2,
  ) {}

  onClick() {
    this.renderer.setProperty(this.el.nativeElement, "disabled", true);
    setTimeout(() => {
      this.renderer.setProperty(this.el.nativeElement, "disabled", false);
    }, ENABLE_TIMEOUT);
  }
}
