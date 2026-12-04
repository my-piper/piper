import {
  Component,
  ChangeDetectionStrategy,
  computed,
  inject,
  input,
  output,
} from "@angular/core";
import { rxResource } from "@angular/core/rxjs-interop";
import { plainToInstance } from "class-transformer";
import { delay, map } from "rxjs";
import { LaunchArtefact } from "src/models/launch";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { toInstance, toPlain } from "src/utils/models";
import { ArtefactsFilter } from "./models";

@Component({
  selector: "app-artefacts",
  host: {
    "[attr.data-mode]": "mode()",
  },
  templateUrl: "./artefacts.component.html",
  styleUrls: ["./artefacts.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: false,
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
