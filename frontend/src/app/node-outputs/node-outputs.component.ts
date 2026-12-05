import {
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { Launch } from "src/models/launch";
import { Node, NodeStatus } from "src/models/node";
import { LaunchFeeds, NodeFeed } from "src/services/launch-feeds";
import { NodeOutputs } from "src/types/node";
import { IoValueComponent } from "../io-value/io-value.component";
import { KeyValuePipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";

/** The outputs of the node the drawer opens, live from the Launch feed. */
@Component({
  selector: "app-node-outputs",
  templateUrl: "./node-outputs.component.html",
  styleUrls: ["./node-outputs.component.scss"],
  imports: [IoValueComponent, KeyValuePipe, I18nPipe],
})
export class NodeOutputsComponent implements OnInit {
  private readonly feeds = inject(LaunchFeeds);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly node = signal<Node | null>(null);

  private readonly feed = signal<NodeFeed | null>(null);

  readonly outputs = computed<NodeOutputs | null | undefined>(() =>
    this.feed()?.outputs(),
  );

  readonly status = computed<NodeStatus | null>(
    () => this.feed()?.status() ?? null,
  );

  constructor() {
    this.destroyRef.onDestroy(() => this.feed()?.release());
  }

  ngOnInit() {
    this.route.data
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ launch, node: { id, node } }) => {
        this.node.set(node);
        // Watch the new node before releasing the old one: the launch's room
        // stays joined while the drawer switches nodes.
        const previous = this.feed();
        this.feed.set(this.feeds.watch((launch as Launch)._id, id));
        previous?.release();
      });
  }

  copy(text: string) {
    navigator.clipboard.writeText(text);
  }
}
