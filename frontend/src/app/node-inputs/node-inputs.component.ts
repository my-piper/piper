import {
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
  input,
} from "@angular/core";
import { takeUntilDestroyed, toObservable } from "@angular/core/rxjs-interop";
import { Launch } from "src/models/launch";
import { RoutedNode } from "src/resolvers/node";
import { LaunchFeeds, NodeFeed } from "src/services/launch-feeds";
import { NodeInputs } from "src/types/node";
import { IoValueComponent } from "../io-value/io-value.component";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { TruncatedValueComponent } from "../truncated-value/truncated-value.component";

/** The inputs of the node the drawer opens, live from the Launch feed. */
@Component({
  selector: "app-node-inputs",
  templateUrl: "./node-inputs.component.html",
  styleUrls: ["./node-inputs.component.scss"],
  imports: [IoValueComponent, I18nPipe, TruncatedValueComponent],
})
export class NodeInputsComponent {
  private readonly feeds = inject(LaunchFeeds);
  private readonly destroyRef = inject(DestroyRef);

  readonly launch = input.required<Launch>();
  protected readonly routed = input.required<RoutedNode>({ alias: "node" });
  readonly node = computed(() => this.routed().node);

  private readonly feed = signal<NodeFeed | null>(null);

  readonly inputs = computed<NodeInputs | undefined>(() =>
    this.feed()?.inputs(),
  );

  /** The size of inputs too large for the archive to keep, else null. */
  readonly truncated = computed(() => this.feed()?.inputsTruncated() ?? null);

  constructor() {
    this.destroyRef.onDestroy(() => this.feed()?.release());
    toObservable(
      computed(() => ({ launch: this.launch()._id, id: this.routed().id })),
    )
      .pipe(takeUntilDestroyed())
      .subscribe(({ launch, id }) => {
        // Watch the new node before releasing the old one: the launch's room
        // stays joined while the drawer switches nodes.
        const previous = this.feed();
        this.feed.set(this.feeds.watch(launch, id));
        previous?.release();
      });
  }

  copy(text: string) {
    navigator.clipboard.writeText(text);
  }
}
