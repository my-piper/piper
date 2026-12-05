import { Component, computed, inject } from "@angular/core";
import {
  rxResource,
  takeUntilDestroyed,
  toSignal,
} from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { distinctUntilChanged, filter, map, switchMap } from "rxjs";
import { Launch } from "src/models/launch";
import { HttpService } from "src/services/http.service";
import { LaunchFeeds } from "src/services/launch-feeds";
import { JsonPipe } from "@angular/common";

@Component({
  selector: "app-node-state",
  templateUrl: "./node-state.component.html",
  styleUrls: ["./node-state.component.scss"],
  imports: [JsonPipe],
})
export class NodeStateComponent {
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
      this.http
        .get(`launches/${launch}/nodes/${id}/state`)
        .pipe(map((state) => state as object)),
  });

  /** Kept while it reloads; nothing until loaded or when the load failed. */
  readonly state = computed(() =>
    this.loaded.hasValue() ? this.loaded.value() : null,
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
