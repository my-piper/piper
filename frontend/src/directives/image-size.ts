import {
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  input,
  OnInit,
  Renderer2,
  untracked,
} from "@angular/core";

// thanks for ChatGPT here

type Size = { width: number; height: number };

@Directive({
  selector: "[imageSize]",
  host: {
    "(load)": "onLoad()",
    "(error)": "onError()",
    "(window:resize)": "onResize()",
  },
})
export class ImageSizeDirective implements OnInit {
  private readonly hostRef = inject<ElementRef<HTMLImageElement>>(ElementRef);
  private readonly renderer = inject(Renderer2);

  private badge!: HTMLDivElement | null;
  private parent: HTMLElement | null = null;
  private readonly destroyRef = inject(DestroyRef);

  /** An image URL to measure, or a known size. */
  readonly url = input<string | Size | null | undefined>(null, {
    alias: "imageSize",
  });

  constructor() {
    this.destroyRef.onDestroy(() => this.removeBadge());
    // Draws the badge again for each image or size.
    effect(() => {
      const url = this.url();
      untracked(() => {
        this.removeBadge();
        if (url) {
          this.createBadge();
          this.loadImageSize(url);
        }
      });
    });
  }

  ngOnInit() {
    const {
      nativeElement: { parentElement: parent },
    } = this.hostRef;
    this.parent = parent;

    const observer = new MutationObserver(() => this.updatePosition());
    observer.observe(parent, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    this.destroyRef.onDestroy(() => observer.disconnect());
  }

  private loadImageSize(url: string | Size): void {
    if (typeof url === "string") {
      const image = this.renderer.createElement("img");
      this.renderer.setAttribute(image, "src", url);
      this.renderer.setStyle(image, "display", "none");

      const host = this.hostRef.nativeElement;

      this.renderer.listen(image, "load", () => {
        const { naturalWidth: width, naturalHeight: height } = image;
        this.renderer.removeChild(host, image);

        this.renderer.setProperty(
          this.badge,
          "textContent",
          `${width} × ${height}`,
        );
        this.updatePosition();
      });
      this.renderer.appendChild(host, image);
    } else if (typeof url === "object") {
      const { width, height } = url;
      this.renderer.setProperty(
        this.badge,
        "textContent",
        `${width} × ${height}`,
      );
      this.updatePosition();
    }
  }

  private createBadge() {
    const badge = this.renderer.createElement("div");
    this.renderer.setStyle(badge, "position", "absolute");
    this.renderer.setStyle(badge, "display", "none");
    this.renderer.setStyle(badge, "top", "0");
    this.renderer.setStyle(badge, "left", "0");
    this.renderer.setStyle(badge, "background", "rgba(0, 0, 0, 0.5)");
    this.renderer.setStyle(badge, "color", "#fff");
    this.renderer.setStyle(badge, "padding", "1px 4px");
    this.renderer.setStyle(badge, "fontSize", "10px");
    this.renderer.setStyle(badge, "zIndex", "1");
    this.renderer.setStyle(badge, "white-space", "nowrap");
    this.renderer.setStyle(badge, "pointerEvents", "none");

    const {
      nativeElement: { parentElement: parent },
    } = this.hostRef;

    const parentStyle = getComputedStyle(parent);
    if (parentStyle.position === "static") {
      this.renderer.setStyle(parent, "position", "relative");
    }

    this.renderer.appendChild(parent, badge);

    this.badge = badge;
    this.parent = parent;
  }

  private removeBadge() {
    if (this.badge && this.parent) {
      this.renderer.removeChild(this.parent, this.badge);
      this.badge = null;
    }
  }

  onLoad(): void {
    if (this.badge) {
      this.renderer.setStyle(this.badge, "display", "block");
      this.updatePosition();
    }
  }

  private updatePosition() {
    if (!this.badge) {
      return;
    }

    const img = this.hostRef.nativeElement;
    const parent = this.parent || img.parentElement;
    if (!img || !parent) {
      return;
    }

    const top = img.offsetTop;
    const left = img.offsetLeft + img.offsetWidth - this.badge.offsetWidth;

    this.renderer.setStyle(this.badge, "top", `${top}px`);
    this.renderer.setStyle(this.badge, "left", `${left}px`);
  }

  onError() {
    if (this.badge) {
      this.renderer.setStyle(this.badge, "display", "none");
    }
  }

  onResize() {
    this.updatePosition();
  }
}
