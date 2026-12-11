import {
  Component,
  OnInit,
  computed,
  effect,
  input,
  signal,
  untracked,
  inject,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { assign } from "lodash";
import { merge, scan } from "rxjs";
import { LaunchRequest } from "src/models/launch-request";
import { Node } from "src/models/node";
import { NodeFlow } from "src/models/node-flow";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { TuiButton, TuiDropdown } from "@taiga-ui/core";
import { NgTemplateOutlet } from "@angular/common";
import { SplitPipe } from "src/pipes/split";
import { ImageProxyPipe } from "src/pipes/image-proxy";
import { ObjectPathsPipe } from "src/pipes/object-paths";
import { ParseJsonPipe } from "src/pipes/parse-json";

@Component({
  selector: "app-edit-flow-transformer",
  templateUrl: "./edit-flow-transformer.component.html",
  styleUrls: ["./edit-flow-transformer.component.scss"],
  imports: [
    ReactiveFormsModule,
    TuiButton,
    NgTemplateOutlet,
    SplitPipe,
    ImageProxyPipe,
    ObjectPathsPipe,
    ParseJsonPipe,
    TuiDropdown,
  ],
})
export class EditFlowTransformerComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly projectManager = inject(ProjectManager);

  /** Whether the JSON path list dropdown is open. */
  readonly pathsOpen = signal(false);

  readonly project = input.required<Project>();

  readonly launchRequest = input.required<LaunchRequest>();

  readonly id = input.required<string>();

  readonly flow = input.required<NodeFlow>();

  readonly from = input.required<{
    id: string;
    node: Node;
  }>();

  readonly to = input.required<{
    id: string;
    node: Node;
  }>();

  indexControl = this.fb.control<number>(0);
  pathControl = this.fb.control<string>(null);
  form = this.fb.group({
    index: this.indexControl,
    path: this.pathControl,
  });

  /**
   * Counts the project's edits. The canvas fills a Node's sample outputs in
   * the launch request in place, so the sample is reread on each edit.
   */
  private readonly revision = toSignal(
    merge(this.projectManager.dirty, this.projectManager.updates).pipe(
      scan((count) => count + 1, 0),
    ),
    { initialValue: 0 },
  );

  /**
   * The sample output of the source Node the transformer picks from: image
   * URLs joined with `|` or a JSON text.
   */
  readonly sample = computed(() => {
    this.revision();
    return this.launchRequest()
      .nodes.get(this.from().id)
      ?.outputs?.get(this.flow().output) as string | undefined;
  });

  constructor() {
    // the form shows the transformer of each flow it is given
    effect(() => {
      const flow = this.flow();
      untracked(() => this.build(flow));
    });
  }

  ngOnInit() {
    this.form.valueChanges.subscribe(() => this.save());
  }

  private build(flow: NodeFlow) {
    const {
      transformer: { index, path },
    } = flow;
    this.form.patchValue({ index, path }, { emitEvent: false });
  }

  down() {
    const index = this.indexControl.value;
    if (index <= 0) {
      return;
    }
    this.indexControl.setValue(index - 1);
  }

  up() {
    const index = this.indexControl.value;
    const value = this.sample();
    if (value) {
      const array = value.split("|");
      if (index >= array.length - 1) {
        return;
      }
      this.indexControl.setValue(index + 1);
    }
  }

  setPath(path: string) {
    this.pathControl.setValue(path);
    this.pathsOpen.set(false);
  }

  save() {
    const { index, path } = this.form.getRawValue();
    assign(this.flow().transformer, { index, path });

    this.projectManager.markDirty();
  }
}
