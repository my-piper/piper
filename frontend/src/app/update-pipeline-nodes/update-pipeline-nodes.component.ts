import {
  Component,
  computed,
  DestroyRef,
  inject,
  linkedSignal,
} from "@angular/core";
import {
  rxResource,
  takeUntilDestroyed,
  toSignal,
} from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { delay, map } from "rxjs";
import { PipelineNodeUpdates } from "src/models/node";
import { Project } from "src/models/project";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { UI, UI_DELAY } from "src/consts/ui";
import { toInstance } from "src/utils/models";
import { PipelineEditor } from "src/utils/pipeline-editor";
import { TuiIcon, TuiButton } from "@taiga-ui/core";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";
import { TuiSkeleton } from "@taiga-ui/kit";
import { KeyValuePipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { MockArrayPipe } from "src/pipes/mock-array.pipe";
import { YamlPipe } from "src/pipes/yaml";

@Component({
  selector: "app-update-pipeline-nodes",
  templateUrl: "./update-pipeline-nodes.component.html",
  styleUrls: ["./update-pipeline-nodes.component.scss"],
  imports: [
    TuiIcon,
    TuiButton,
    MonacoEditorModule,
    TuiSkeleton,
    KeyValuePipe,
    I18nPipe,
    MockArrayPipe,
    YamlPipe,
  ],
})
export class UpdatePipelineNodesComponent {
  private readonly projectManager = inject(ProjectManager);
  private readonly http = inject(HttpService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  ui = UI;

  /**
   * The routed project and an editor that replaces its Nodes the way the
   * canvas does; each replacement is saved.
   */
  private readonly context = toSignal(
    this.route.data.pipe(
      map((data) => {
        const project = data["project"] as Project;
        const editor = new PipelineEditor(
          project.pipeline,
          project.launchRequest,
        );
        editor.changed
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe(() => this.projectManager.markDirty());
        return { project, editor };
      }),
    ),
  );

  /** Catalog versions of the project's nodes that differ from the pipeline. */
  readonly nodeUpdates = rxResource({
    params: () => this.context()?.project._id,
    stream: ({ params: id }) =>
      this.http.get(`projects/${id}/check-node-updates`).pipe(
        delay(UI_DELAY),
        map((json) => toInstance(json as object, PipelineNodeUpdates)),
      ),
  });

  readonly updates = computed(() =>
    this.nodeUpdates.hasValue() ? this.nodeUpdates.value()?.updates : null,
  );

  /** Ids of the nodes replaced in this session; reset with the project. */
  readonly updated = linkedSignal({
    source: this.context,
    computation: () => new Set<string>(),
  });
  readonly updatedAll = linkedSignal({
    source: this.context,
    computation: () => false,
  });
  /** The node whose diff is shown. */
  readonly active = linkedSignal({
    source: this.context,
    computation: (): string | null => null,
  });

  update() {
    const id = this.active();
    const node = this.updates()?.get(id);
    if (!node) {
      return;
    }
    this.context().editor.replaceNode(id, node.updated);
    this.updated.update((updated) => new Set(updated).add(id));
  }

  updateAll() {
    const updated = new Set(this.updated());
    for (const [id, node] of this.updates() ?? []) {
      this.context().editor.replaceNode(id, node.updated);
      updated.add(id);
    }
    this.updated.set(updated);
    this.updatedAll.set(true);
  }

  select(node: string) {
    this.active.set(node);
  }
}
