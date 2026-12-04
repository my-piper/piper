import { Component, computed, inject } from "@angular/core";
import { rxResource, toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { plainToInstance } from "class-transformer";
import { delay, map } from "rxjs";
import {
  PipelineMessage,
  PipelineMessagesFilter,
} from "src/models/pipeline-message";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { toPlain } from "src/utils/models";

@Component({
  selector: "app-pipeline-messages",
  templateUrl: "./pipeline-messages.component.html",
  styleUrls: ["./pipeline-messages.component.scss"],
  standalone: false,
})
export class PipelineMessagesComponent {
  private readonly http = inject(HttpService);
  private readonly route = inject(ActivatedRoute);

  readonly filter = toSignal(
    this.route.data.pipe(map(({ filter }) => filter as PipelineMessagesFilter)),
    { requireSync: true },
  );

  private readonly loaded = rxResource({
    params: () => this.filter(),
    stream: ({ params: filter }) =>
      this.http.get("pipeline-messages", toPlain(filter)).pipe(
        delay(UI_DELAY),
        map((arr) =>
          (arr as object[]).map((e) => plainToInstance(PipelineMessage, e)),
        ),
      ),
  });

  readonly loading = this.loaded.isLoading;

  /** Nothing while loading or when the load failed. */
  readonly messages = computed(() =>
    this.loaded.hasValue() ? this.loaded.value() : [],
  );
}
