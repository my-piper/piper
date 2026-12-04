import {
  DestroyRef,
  DOCUMENT,
  Directive,
  ElementRef,
  inject,
  input,
  Renderer2,
} from "@angular/core";
import { DropZoneHub } from "src/services/drop-zone.hub";

// thanks for ChatGPT here

/**
 * Drags a copy of the host over the page and drops `payload` on the drop
 * zone under it (DropZoneHub). The document's pointer moves are listened to
 * only while dragging, outside the template.
 */
@Directive({
  selector: "[dragClone]",
  host: {
    style: "touch-action: none",
    "(pointerdown)": "onPointerDown($event)",
  },
  standalone: false,
})
export class DragCloneDirective {
  private readonly dropZoneHub = inject(DropZoneHub);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly renderer = inject(Renderer2);
  private readonly document = inject(DOCUMENT);

  private clonedElement?: HTMLElement;
  private dragging = false;
  private offsetX = 0;
  private offsetY = 0;
  private left = 0;
  private top = 0;
  private cloneW = 0;
  private cloneH = 0;

  readonly dragClone = input.required<{ payload: unknown }>();

  private readonly onMove = (event: PointerEvent) => this.onPointerMove(event);
  private readonly onUp = (event: PointerEvent) => this.onPointerUp(event);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cleanup());
  }

  onPointerDown(event: PointerEvent) {
    const { button, pointerType } = event;
    if (button !== 0 && pointerType !== "touch" && pointerType !== "pen")
      return;

    const target = event.target as HTMLElement;
    if (target.closest("a, button, input, textarea, select")) {
      return;
    }

    const host = this.hostRef.nativeElement;

    event.preventDefault();
    host.setPointerCapture?.(event.pointerId);

    const rect = host.getBoundingClientRect();
    this.offsetX = event.clientX - rect.left;
    this.offsetY = event.clientY - rect.top;
    this.cloneW = rect.width;
    this.cloneH = rect.height;

    // 1) Make a deep clone
    const clone = host.cloneNode(true) as HTMLElement;

    // 2) Inline computed styles (host + subtree)
    inlineComputedStylesDeep(host, clone);

    this.clonedElement = clone;

    // 3) Override positioning for drag preview
    this.renderer.setStyle(clone, "position", "fixed");
    this.renderer.setStyle(clone, "left", `${rect.left}px`);
    this.renderer.setStyle(clone, "top", `${rect.top}px`);
    this.renderer.setStyle(clone, "width", `${rect.width}px`);
    this.renderer.setStyle(clone, "height", `${rect.height}px`);
    this.renderer.setStyle(clone, "cursor", "grabbing");
    this.renderer.setStyle(clone, "opacity", "0.75");
    this.renderer.setStyle(clone, "userSelect", "none");
    this.renderer.setStyle(clone, "zIndex", "9999");
    this.renderer.setStyle(clone, "margin", "0");

    // 4) Append to body so it isn't clipped
    this.renderer.appendChild(this.document.body, clone);
    this.renderer.setStyle(this.document.body, "cursor", "grabbing");
    this.dragging = true;
    this.document.addEventListener("pointermove", this.onMove);
    this.document.addEventListener("pointerup", this.onUp);
  }

  private onPointerMove(ev: PointerEvent) {
    if (!this.dragging || !this.clonedElement) {
      return;
    }

    let left = ev.clientX - this.offsetX;
    let top = ev.clientY - this.offsetY;

    left = Math.min(Math.max(0, left), window.innerWidth - this.cloneW);
    top = Math.min(Math.max(0, top), window.innerHeight - this.cloneH);

    this.left = left;
    this.top = top;

    this.renderer.setStyle(this.clonedElement, "left", `${left}px`);
    this.renderer.setStyle(this.clonedElement, "top", `${top}px`);
  }

  private onPointerUp({ pointerId }: PointerEvent) {
    if (!this.dragging) {
      return;
    }

    const hints = this.document.elementsFromPoint(this.left, this.top);
    const { payload } = this.dragClone();
    this.dropZoneHub.drop(hints, this.left, this.top, payload);

    this.hostRef.nativeElement.releasePointerCapture?.(pointerId);
    this.cleanup();
  }

  private cleanup() {
    this.document.removeEventListener("pointermove", this.onMove);
    this.document.removeEventListener("pointerup", this.onUp);
    if (this.clonedElement?.parentElement) {
      this.renderer.removeChild(
        this.clonedElement.parentElement,
        this.clonedElement,
      );
    }
    this.dragging = false;
    this.renderer.removeStyle(this.document.body, "cursor");
    this.clonedElement = null;
  }
}

function inlineComputedStylesDeep(src: HTMLElement, dst: HTMLElement) {
  copyComputedStyles(src, dst);

  const srcKids = src.querySelectorAll<HTMLElement>("*");
  const dstKids = dst.querySelectorAll<HTMLElement>("*");

  for (let i = 0; i < srcKids.length && i < dstKids.length; i++) {
    copyComputedStyles(srcKids[i], dstKids[i]);
  }
}

function copyComputedStyles(src: HTMLElement, dst: HTMLElement) {
  const computed = getComputedStyle(src);

  for (let i = 0; i < computed.length; i++) {
    const property = computed[i];
    const value = computed.getPropertyValue(property);
    if (!value) {
      continue;
    }
    const priority = computed.getPropertyPriority(property);
    dst.style.setProperty(property, value, priority);
  }
}
