import { Component, computed, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import {
  ActivatedRoute,
  RouterLinkActive,
  RouterLink,
  RouterOutlet,
} from "@angular/router";
import { map, merge, scan } from "rxjs";
import { Node } from "src/models/node";
import { ProjectManager } from "src/services/project.manager";
import { TuiTabs } from "@taiga-ui/kit";
import { I18nPipe } from "src/pipes/i18n.pipe";

@Component({
  selector: "app-edit-node",
  templateUrl: "./edit-node.component.html",
  styleUrls: ["./edit-node.component.scss"],
  imports: [RouterLinkActive, RouterLink, RouterOutlet, I18nPipe, TuiTabs],
})
export class EditNodeComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly projectManager = inject(ProjectManager);

  private readonly node = toSignal(
    this.route.data.pipe(map(({ node }) => (node as { node: Node }).node)),
    { requireSync: true },
  );

  /**
   * Counts the project's edits and reloads. The tabs edit the Node model in
   * place (it is shared with the canvas), so the header rereads it on each.
   */
  private readonly revision = toSignal(
    merge(this.projectManager.dirty, this.projectManager.updates).pipe(
      scan((count) => count + 1, 0),
    ),
    { initialValue: 0 },
  );

  readonly title = computed(() => {
    this.revision();
    return this.node().title;
  });

  readonly description = computed(() => {
    this.revision();
    return this.node().description;
  });
}
