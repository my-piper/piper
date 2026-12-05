import { Component, computed, inject, input } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { RouterLinkActive, RouterLink, RouterOutlet } from "@angular/router";
import { merge, scan } from "rxjs";
import { RoutedNode } from "src/resolvers/node";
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
  private readonly projectManager = inject(ProjectManager);

  /** The resolved `node` datum is `{ id, node }`; the view needs the Node. */
  protected readonly node = input.required({
    transform: ({ node }: RoutedNode) => node,
  });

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
