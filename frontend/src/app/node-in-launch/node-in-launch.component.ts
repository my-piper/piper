import { Component, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import {
  ActivatedRoute,
  RouterLinkActive,
  RouterLink,
  RouterOutlet,
} from "@angular/router";
import { map } from "rxjs";
import { Node } from "src/models/node";
import { DrawerCloseComponent } from "../drawer-close/drawer-close.component";
import { TuiTabs } from "@taiga-ui/kit";
import { I18nPipe } from "src/pipes/i18n.pipe";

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
  readonly node = toSignal(
    inject(ActivatedRoute).data.pipe(
      map(({ node }) => (node as { node: Node }).node),
    ),
    { requireSync: true },
  );
}
