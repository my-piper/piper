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
import { Node } from "src/models/node";
import { LaunchFeeds, NodeFeed } from "src/services/launch-feeds";
import { NodeInputs } from "src/types/node";
import { IoValueComponent } from "../io-value/io-value.component";
import { I18nPipe } from "src/pipes/i18n.pipe";

/** The inputs of the node the drawer opens, live from the Launch feed. */
@Component({
  selector: "app-node-inputs",
  templateUrl: "./node-inputs.component.html",
  styleUrls: ["./node-inputs.component.scss"],
  imports: [IoValueComponent, I18nPipe],
})
export class NodeInputsComponent implements OnInit {
  private readonly feeds = inject(LaunchFeeds);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  readonly node = signal<Node | null>(null);

  private readonly feed = signal<NodeFeed | null>(null);

  readonly inputs = computed<NodeInputs | undefined>(() =>
    this.feed()?.inputs(),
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
