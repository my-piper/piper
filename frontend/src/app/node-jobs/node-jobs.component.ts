import { Component, computed, inject } from "@angular/core";
import {
  rxResource,
  takeUntilDestroyed,
  toSignal,
} from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { plainToInstance } from "class-transformer";
import { delay, distinctUntilChanged, filter, map, switchMap } from "rxjs";
import { Launch } from "src/models/launch";
import { NodeJob } from "src/models/node-job";
import { HttpService } from "src/services/http.service";
import { LaunchFeeds } from "src/services/launch-feeds";
import { UI_DELAY } from "src/consts/ui";
import { DatePipe } from "@angular/common";
import { DurationPipe } from "src/pipes/duration";

@Component({
  selector: "app-node-jobs",
  templateUrl: "./node-jobs.component.html",
  styleUrls: ["./node-jobs.component.scss"],
  imports: [DatePipe, DurationPipe],
})
export class NodeJobsComponent {
  private readonly feeds = inject(LaunchFeeds);
  private readonly http = inject(HttpService);
  private readonly route = inject(ActivatedRoute);

  /** The node the drawer opens: its launch and id, from the route. */
  private readonly node = toSignal(
    this.route.data.pipe(
      map(({ launch, node }) => ({
        launch: (launch as Launch)._id,
        id: (node as { id: string }).id,
      })),
    ),
    { requireSync: true },
  );

  private readonly loaded = rxResource({
    params: () => this.node(),
    stream: ({ params: { launch, id } }) =>
      this.http.get(`launches/${launch}/nodes/${id}/jobs`).pipe(
        delay(UI_DELAY),
        map((arr) => (arr as object[]).map((e) => plainToInstance(NodeJob, e))),
      ),
  });

  /** Kept while they reload; none until loaded or when the load failed. */
  readonly jobs = computed(() =>
    this.loaded.hasValue() ? this.loaded.value() : [],
  );

  constructor() {
    // Reloads when its node is about to repeat, from the launch's feed.
    this.route.data
      .pipe(
        map(({ launch }) => (launch as Launch)._id),
        distinctUntilChanged(),
        switchMap((launch) => this.feeds.events(launch, null, ["repeat"])),
        filter(({ node }) => node === this.node().id),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.loaded.reload());
  }
}
