import { Component, inject, input } from "@angular/core";
import { takeUntilDestroyed, toObservable } from "@angular/core/rxjs-interop";
import { RouterLink } from "@angular/router";
import { delay, map } from "rxjs";
import {
  PipelineMessage,
  PipelineMessagesFilter,
} from "src/models/pipeline-message";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { CursorPager } from "src/utils/cursor-pager";
import { mapTo, toInstance, toPlain } from "src/utils/models";
import { DatePipe } from "@angular/common";
import { MarkdownPipe } from "src/pipes/markdown";
import { LoadMoreComponent } from "../load-more/load-more.component";

/**
 * How many messages a page asks for. A page shorter than this is the last
 * one (ADR 0028).
 */
export const PAGE_SIZE = 50;

/**
 * The Pipeline Messages of a Launch or Project, newest first, loaded page by
 * page as the end scrolls into view; a new filter reads them from the start.
 */
@Component({
  selector: "app-pipeline-messages",
  templateUrl: "./pipeline-messages.component.html",
  styleUrls: ["./pipeline-messages.component.scss"],
  imports: [RouterLink, DatePipe, MarkdownPipe, LoadMoreComponent],
})
export class PipelineMessagesComponent {
  private readonly http = inject(HttpService);

  readonly filter = input.required<PipelineMessagesFilter>();

  readonly pager = new CursorPager<PipelineMessage>({
    limit: PAGE_SIZE,
    fetch: (cursor, limit) =>
      this.http
        .get(
          "pipeline-messages",
          toPlain(
            mapTo({ ...this.filter(), cursor, limit }, PipelineMessagesFilter),
          ),
        )
        .pipe(
          delay(UI_DELAY),
          map((arr) =>
            (arr as object[]).map((plain) =>
              toInstance(plain, PipelineMessage),
            ),
          ),
        ),
  });
  readonly messages = this.pager.items;
  readonly loading = this.pager.loading;
  readonly failed = this.pager.failed;

  constructor() {
    toObservable(this.filter)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.pager.reload());
  }
}
