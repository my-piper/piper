import { Component, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { map } from "rxjs";
import { Node } from "src/models/node";

/** A node's drawer on a launch's canvas: its title and the run's tabs. */
@Component({
  selector: "app-node-in-launch",
  templateUrl: "./node-in-launch.component.html",
  styleUrls: ["./node-in-launch.component.scss"],
  standalone: false,
})
export class NodeInLaunchComponent {
  readonly node = toSignal(
    inject(ActivatedRoute).data.pipe(
      map(({ node }) => (node as { node: Node }).node),
    ),
    { requireSync: true },
  );
}
