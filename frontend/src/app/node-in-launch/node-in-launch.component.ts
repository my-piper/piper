import { Component, computed, input } from "@angular/core";
import { RouterLinkActive, RouterLink, RouterOutlet } from "@angular/router";
import { RoutedNode } from "src/resolvers/node";
import { DrawerCloseComponent } from "../drawer-close/drawer-close.component";
import { TuiTabs } from "@taiga-ui/kit";
import { I18nPipe } from "src/pipes/i18n.pipe";
import {
  effectiveExecution,
  EXECUTION_LABELS,
  executionHint,
} from "src/utils/node-execution";

/** A node's drawer on a launch's canvas: its title and the run's tabs. */
@Component({
  selector: "app-node-in-launch",
  templateUrl: "./node-in-launch.component.html",
  styleUrls: ["./node-in-launch.component.scss"],
  imports: [
    DrawerCloseComponent,
    RouterLinkActive,
    RouterLink,
    RouterOutlet,
    I18nPipe,
    TuiTabs,
  ],
})
export class NodeInLaunchComponent {
  /** The resolved `node` datum is `{ id, node }`; the view needs the Node. */
  readonly node = input.required({
    transform: ({ node }: RoutedNode) => node,
  });

  /** The mode the node's jobs ran with: a Deploy node's is always rapid. */
  readonly execution = computed(() => effectiveExecution(this.node()));

  readonly executionLabel = computed(() => EXECUTION_LABELS[this.execution()]);

  readonly executionHint = computed(() => executionHint(this.node()));
}
