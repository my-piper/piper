import { Component, computed, inject, input, output } from "@angular/core";
import { rxResource } from "@angular/core/rxjs-interop";
import { plainToInstance } from "class-transformer";
import { delay, map } from "rxjs";
import { LaunchArtefact } from "src/models/launch";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { toInstance, toPlain } from "src/utils/models";
import { ArtefactsFilter } from "./models";
import { ImageFallbackDirective } from "../../directives/image-fall-back.directive";
import { InspectDirective } from "../../directives/inspect";
import { TuiSkeleton } from "@taiga-ui/kit";
import { TuiButton } from "@taiga-ui/core";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { MockArrayPipe } from "src/pipes/mock-array.pipe";
import { ImageProxyPipe } from "src/pipes/image-proxy";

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

  // HttpService logs a failed request; the list then shows as empty
  private readonly loaded = rxResource({
    params: () => toInstance(this.filter(), ArtefactsFilter),
    stream: ({ params: filter }) =>
      this.http.get("artefacts", toPlain(filter)).pipe(
        delay(UI_DELAY),
        map((arr) =>
          (arr as object[]).map((e) => plainToInstance(LaunchArtefact, e)),
        ),
      ),
  });

  readonly artefacts = computed(() =>
    this.loaded.hasValue() ? this.loaded.value() : [],
  );
  readonly loading = this.loaded.isLoading;

  select(url: string) {
    this.selected.emit(url);
  }
}
