import { Component, inject, input, output } from "@angular/core";
import { takeUntilDestroyed, toObservable } from "@angular/core/rxjs-interop";
import { delay, map } from "rxjs";
import { LaunchArtefact } from "src/models/launch";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { valuable } from "src/utils/assign";
import { CursorPager } from "src/utils/cursor-pager";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { ArtefactsFilter } from "./models";
import { ImageFallbackDirective } from "../../directives/image-fall-back.directive";
import { InspectDirective } from "../../directives/inspect";
import { LoadMoreComponent } from "../load-more/load-more.component";
import { TuiSkeleton } from "@taiga-ui/kit";
import { TuiButton } from "@taiga-ui/core";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { MockArrayPipe } from "src/pipes/mock-array.pipe";
import { ImageProxyPipe } from "src/pipes/image-proxy";

/**
 * How many artefacts a page asks for. A page shorter than this is the last
 * one (ADR 0028).
 */
export const PAGE_SIZE = 20;

@Component({
  selector: "app-artefacts",
  host: {
    "[attr.data-mode]": "mode()",
  },
  templateUrl: "./artefacts.component.html",
  styleUrls: ["./artefacts.component.scss"],
  imports: [
    ImageFallbackDirective,
    InspectDirective,
    LoadMoreComponent,
    TuiSkeleton,
    TuiButton,
    MockArrayPipe,
    ImageProxyPipe,
    I18nPipe,
  ],
})
export class ArtefactsComponent {
  private readonly http = inject(HttpService);

  readonly mode = input<"view" | "select">("view");

  /** Every use binds a filter; a new one loads the matching artefacts. */
  readonly filter = input.required<Partial<ArtefactsFilter>>();

  readonly selected = output<string>();

  // not a resource: pages are appended by cursor (docs/angular.md);
  // HttpService logs a failed request, the list then shows as empty
  readonly pager = new CursorPager<LaunchArtefact>({
    limit: PAGE_SIZE,
    fetch: (cursor, limit) => {
      const filter = mapTo(
        { ...this.filter(), ...(cursor ? { cursor } : {}), limit },
        ArtefactsFilter,
      );
      return this.http.get("artefacts", valuable(toPlain(filter))).pipe(
        delay(UI_DELAY),
        map((arr) =>
          (arr as object[]).map((e) => toInstance(e, LaunchArtefact)),
        ),
      );
    },
  });

  readonly artefacts = this.pager.items;
  readonly loading = this.pager.loading;

  constructor() {
    toObservable(this.filter)
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        // another filter lists other artefacts: show the placeholder, and
        // nothing if the first page fails
        this.artefacts.set([]);
        this.pager.reload();
      });
  }

  select(url: string) {
    this.selected.emit(url);
  }
}
