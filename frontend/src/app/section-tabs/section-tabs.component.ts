import { NgTemplateOutlet } from "@angular/common";
import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from "@angular/core";
import { RouterLink, RouterLinkActive } from "@angular/router";
import { TuiDataList, TuiDropdown, TuiIcon } from "@taiga-ui/core";
import { TuiBadge, TuiTabs } from "@taiga-ui/kit";
import isEqual from "lodash/isEqual";
import { fitSections, SectionWidths } from "./fit-sections";

export interface SectionTab {
  /** Names the section in `active`, e.g. its route's path. */
  id: string;
  label: string;
  icon: string;
  link: unknown[];
  badge?: {
    count: number;
    /** A `negative` badge also marks "⋯" while its tab is collapsed. */
    appearance: "neutral" | "negative";
    /** What the count means, for screen readers. */
    label?: string;
  };
}

/**
 * A page's section tabs in the app top bar (#1080): as many as fit, the rest
 * in a menu under "⋯", which names the open section when it is one of them.
 *
 * Not `tui-tabs-with-more`: it counts 16px between tabs, the bar's have 2px,
 * and it can't tell which of its tabs are collapsed.
 */
@Component({
  selector: "app-section-tabs",
  templateUrl: "./section-tabs.component.html",
  styleUrls: ["./section-tabs.component.scss"],
  host: { "[style.min-inline-size.px]": "moreWidth()" },
  imports: [
    NgTemplateOutlet,
    RouterLink,
    RouterLinkActive,
    TuiBadge,
    TuiDataList,
    TuiDropdown,
    TuiIcon,
    TuiTabs,
  ],
})
export class SectionTabsComponent {
  readonly sections = input.required<SectionTab[]>();
  /** The open section's id. */
  readonly active = input.required<string | null>();

  readonly menuOpen = signal(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly ruler = viewChild.required<ElementRef<HTMLElement>>("ruler");
  /** Counts the size changes of the bar and of the tabs (a font, a badge). */
  private readonly resizes = signal(0);
  private readonly widths = signal<SectionWidths | null>(null, {
    equal: isEqual,
  });

  readonly activeIndex = computed(() =>
    this.sections().findIndex(({ id }) => id === this.active()),
  );
  private readonly count = computed(() => {
    const widths = this.widths();
    return widths
      ? fitSections(widths, this.activeIndex())
      : this.sections().length;
  });
  readonly visible = computed(() => this.sections().slice(0, this.count()));
  readonly collapsed = computed(() => this.sections().slice(this.count()));

  readonly activeSection = computed(
    () => this.sections()[this.activeIndex()] ?? null,
  );
  /** The open section, when its tab is collapsed. */
  readonly collapsedActive = computed(() =>
    this.activeIndex() >= this.count() ? this.activeSection() : null,
  );
  /** A collapsed badge that needs attention: a dot on "⋯". */
  readonly alert = computed(
    () =>
      this.collapsed().find(({ badge }) => badge?.appearance === "negative")
        ?.badge ?? null,
  );
  readonly moreLabel = computed(() =>
    [
      this.collapsedActive()?.label,
      "More sections",
      this.alert() && (this.alert().label ?? this.alert().count),
    ]
      .filter(Boolean)
      .join(", "),
  );
  /** The row never gets narrower than its button; the name shrinks first. */
  readonly moreWidth = computed(() => {
    const widths = this.widths();
    return widths ? Math.ceil(Math.max(widths.more, widths.moreActive)) : null;
  });

  constructor() {
    const observer = new ResizeObserver(() =>
      this.resizes.update((count) => count + 1),
    );
    inject(DestroyRef).onDestroy(() => observer.disconnect());

    afterRenderEffect(() => {
      observer.observe(this.host.nativeElement);
      observer.observe(this.ruler().nativeElement);
    });
    // the DOM's sizes, read again after each change that may move them
    afterRenderEffect({
      read: () => {
        this.sections();
        this.active();
        this.resizes();
        this.widths.set(this.measure());
      },
    });
  }

  // Tab stops once in the row, on the open section, and the arrows go on from
  // there (Taiga's tabs); these two join the "more" button to them.
  focusMore(event: Event) {
    const more = this.host.nativeElement.querySelector<HTMLElement>(".more");
    if (more && event.target === this.lastTab()) {
      event.preventDefault();
      more.focus();
    }
  }

  focusLastTab(event: Event) {
    event.preventDefault();
    this.lastTab()?.focus();
  }

  private lastTab(): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>(
      "tui-tabs > a:last-of-type",
    );
  }

  private measure(): SectionWidths {
    const boxes = Array.from(this.ruler().nativeElement.children, (element) =>
      element.getBoundingClientRect(),
    );
    const [more, moreActive, ...tabs] = boxes;
    return {
      available: this.host.nativeElement.clientWidth,
      tabs: tabs.map(({ width }) => width),
      gap: moreActive.left - more.right,
      more: more.width,
      moreActive: moreActive.width,
    };
  }
}
