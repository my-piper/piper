import { routeStream } from "src/app/utils/route";
import { RoutedNode } from "src/resolvers/node";
import {
  Component,
  DestroyRef,
  inject,
  OnInit,
  computed,
  input,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import assign from "lodash/assign";
import { debounceTime } from "rxjs";
import { Node } from "src/models/node";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";

@Component({
  selector: "app-edit-node-app",
  templateUrl: "./edit-node-app.component.html",
  styleUrls: ["./edit-node-app.component.scss"],
  imports: [ReactiveFormsModule, MonacoEditorModule],
})
export class EditNodeAppComponent implements OnInit {
  private readonly projectManager = inject(ProjectManager);
  private readonly fb = inject(FormBuilder);

  // route params and resolved data (#712)
  protected readonly routedProject = input.required<Project>({
    alias: "project",
  });
  protected readonly routedNode = input.required<RoutedNode>({ alias: "node" });
  /** The routed data as a stream, like `ActivatedRoute.data`. */
  private readonly routeData = routeStream(
    computed(() => ({
      project: this.routedProject(),
      node: this.routedNode(),
    })),
  );

  private readonly destroyRef = inject(DestroyRef);

  project!: Project;
  id!: string;
  node!: Node;

  appControl = this.fb.control<string>(null);
  form = this.fb.group({
    app: this.appControl,
  });

  ngOnInit() {
    // an edit still in the debounce goes to the node it was typed for
    this.destroyRef.onDestroy(() => this.flush());
    this.routeData
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ project, node: { id, node } }) => {
        this.flush();
        [this.project, this.id, this.node] = [project, id, node];
        this.build();
      });
    this.appControl.valueChanges
      .pipe(debounceTime(2000), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.save());
  }

  /** Saves the form's app if it differs from the node's. */
  private flush() {
    if (this.node && (this.appControl.value ?? "") !== (this.node.app ?? "")) {
      this.save();
    }
  }

  private build() {
    const { app } = this.node;
    this.form.patchValue({ app }, { emitEvent: false });
  }

  save() {
    const { app } = this.form.getRawValue();
    assign(this.node, { app });
    this.projectManager.markDirty();
  }
}
