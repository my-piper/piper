import { Component, computed, inject, input } from "@angular/core";
import {
  rxResource,
  takeUntilDestroyed,
  toObservable,
} from "@angular/core/rxjs-interop";
import { plainToInstance } from "class-transformer";
import { delay, distinctUntilChanged, filter, map, switchMap } from "rxjs";
import { Launch } from "src/models/launch";
import { RoutedNode } from "src/resolvers/node";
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

  /** The node the drawer opens: its launch and id, from the route. */
  readonly launch = input.required<Launch>();
  protected readonly routed = input.required<RoutedNode>({ alias: "node" });
  private readonly node = computed(() => ({
    launch: this.launch()._id,
    id: this.routed().id,
  }));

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
    toObservable(this.launch)
      .pipe(
        map(({ _id }) => _id),
        distinctUntilChanged(),
        switchMap((launch) => this.feeds.events(launch, null, ["repeat"])),
        filter(({ node }) => node === this.node().id),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.loaded.reload());
  }
}
