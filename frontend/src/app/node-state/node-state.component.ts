import { Component, computed, inject, input } from "@angular/core";
import {
  rxResource,
  takeUntilDestroyed,
  toObservable,
} from "@angular/core/rxjs-interop";
import { distinctUntilChanged, filter, map, switchMap } from "rxjs";
import { Launch } from "src/models/launch";
import { RoutedNode } from "src/resolvers/node";
import { HttpService } from "src/services/http.service";
import { LaunchFeeds } from "src/services/launch-feeds";
import { JsonPipe } from "@angular/common";
import { isTruncated } from "src/types/node";
import { TruncatedValueComponent } from "../truncated-value/truncated-value.component";

@Component({
  selector: "app-node-state",
  templateUrl: "./node-state.component.html",
  styleUrls: ["./node-state.component.scss"],
  imports: [JsonPipe, TruncatedValueComponent],
})
export class NodeStateComponent {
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
      this.http
        .get(`launches/${launch}/nodes/${id}/state`)
        .pipe(map((state) => state as object)),
  });

  private readonly value = computed(() =>
    this.loaded.hasValue() ? this.loaded.value() : null,
  );

  /** Kept while it reloads; nothing until loaded or when the load failed. */
  readonly state = computed(() => {
    const value = this.value();
    return isTruncated(value) ? null : value;
  });

  /** The size of a state too large for the archive to keep, else null. */
  readonly truncated = computed(() => {
    const value = this.value();
    return isTruncated(value) ? value.size : null;
  });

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
