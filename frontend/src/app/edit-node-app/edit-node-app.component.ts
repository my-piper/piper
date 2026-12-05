import { Component, DestroyRef, inject, OnInit } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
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
  private readonly destroyRef = inject(DestroyRef);

  project!: Project;
  id!: string;
  node!: Node;

  appControl = this.fb.control<string>(null);
  form = this.fb.group({
    app: this.appControl,
  });

  constructor(
    private projectManager: ProjectManager,
    private fb: FormBuilder,
    private route: ActivatedRoute,
  ) {}

  ngOnInit() {
    // an edit still in the debounce goes to the node it was typed for
    this.destroyRef.onDestroy(() => this.flush());
    this.route.data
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
