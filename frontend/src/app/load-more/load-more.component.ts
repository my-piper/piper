import { Component, Signal, input } from "@angular/core";
import { WaIntersectionObserver } from "@ng-web-apis/intersection-observer";

/** What the end of a paged list needs of its `CursorPager`. */
export interface LoadsMore {
  readonly canLoadMore: Signal<boolean>;
  loadMore(): void;
}

/**
 * The end of a list read page by page: while a further page may follow, it
 * loads that page once it scrolls into view. Place it after the list.
 */
@Component({
  selector: "app-load-more",
  template: `
    @if (pager().canLoadMore()) {
      <div
        data-testid="load-more"
        waIntersectionObserver
        waIntersectionThreshold="0.5"
        (waIntersectionObservee)="
          $event[0]?.isIntersecting && pager().loadMore()
        "
      ></div>
    }
  `,
  styles: ":host { display: block; }",
  imports: [WaIntersectionObserver],
})
export class LoadMoreComponent {
  readonly pager = input.required<LoadsMore>();
}
