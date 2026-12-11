import { routeStream } from "src/app/utils/route";
import { RoutedNode } from "src/resolvers/node";
import { Component, OnInit, computed, input, inject } from "@angular/core";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { plainToInstance } from "class-transformer";
import assign from "lodash/assign";
import { Node } from "src/models/node";
import { Project } from "src/models/project";
import { ProjectManager } from "src/services/project.manager";
import { toPlain } from "src/utils/models";
import * as YAML from "yaml";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";

@Component({
  selector: "app-edit-node-yaml",
  templateUrl: "./edit-node-yaml.component.html",
  styleUrls: ["./edit-node-yaml.component.scss"],
  imports: [ReactiveFormsModule, MonacoEditorModule],
})
export class EditNodeYamlComponent implements OnInit {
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

  project!: Project;
  id!: string;
  node!: Node;

  form = this.fb.group({
    node: this.fb.control<string>(null),
  });

  ngOnInit() {
    this.routeData.subscribe(({ project, node: { id, node } }) => {
      [this.project, this.id, this.node] = [project, id, node];
      this.build();
    });
    this.form.valueChanges.subscribe(() => this.save());
  }

  private build() {
    const node = YAML.stringify(toPlain(this.node), {
      lineWidth: 0,
    });
    this.form.patchValue({ node }, { emitEvent: false });
  }

  private save() {
    const { node: yaml } = this.form.getRawValue();
    const node = plainToInstance(Node, YAML.parse(<string>yaml));
    assign(this.node, node);
    this.projectManager.markDirty();
  }
}
