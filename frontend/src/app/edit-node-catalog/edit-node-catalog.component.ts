import {
  ChangeDetectorRef,
  Component,
  OnInit,
  ChangeDetectionStrategy,
  DestroyRef,
  inject,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import { TuiDialogService } from "@taiga-ui/core";
import assign from "lodash/assign";
import { delay, finalize } from "rxjs";
import { AppError } from "src/models/errors";
import { Node, NodeCatalog } from "src/models/node";
import { Project } from "src/models/project";
import SCHEMAS from "src/schemas/compiled.json";
import { HttpService } from "src/services/http.service";
import { ProjectManager } from "src/services/project.manager";
import { UI_DELAY } from "src/consts/ui";
import { Languages } from "src/enums/languages";
import { confirmDelete } from "src/utils/confirm-delete";
import { getLabel } from "src/utils/i18n";
import { toInstance, toPlain } from "src/utils/models";

@Component({
  selector: "app-edit-node-catalog",
  templateUrl: "./edit-node-catalog.component.html",
  styleUrls: ["./edit-node-catalog.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class EditNodeCatalogComponent implements OnInit {
  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);

  schemas = SCHEMAS;

  progress = { publishing: false };
  error!: AppError;

  project!: Project;
  id!: string;
  node!: Node;

  catalogControl = this.fb.control<object>(null);
  form = this.fb.group({
    catalog: this.catalogControl,
  });

  constructor(
    private projectManager: ProjectManager,
    private fb: FormBuilder,
    private route: ActivatedRoute,
    private http: HttpService,
    private cd: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.route.data.subscribe(({ project, node: { id, node } }) => {
      [this.project, this.id, this.node] = [project, id, node];
      this.build();
    });
    this.form.statusChanges.subscribe((status) => {
      if (status === "VALID") {
        this.save();
      }
    });
  }

  private build() {
    const { catalog } = toPlain(this.node);
    this.form.patchValue({
      catalog,
    });
  }

  create() {
    const catalog = new NodeCatalog({
      _id: getLabel(this.node.title, Languages.en)
        .toLowerCase()
        .replace(/\s/g, "_"),
      version: 1,
      package: "some_package",
    });
    this.catalogControl.setValue(toPlain(catalog), {
      emitEvent: false,
    });
  }

  confirmRemove() {
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_remove:Remove?`,
      $localize`:@@message.confirm_remove_node_catalog:Remove this node's catalog entry? It won't be offered in the catalog anymore.`,
      $localize`:@@action.remove:Remove`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.form.setValue({ catalog: null }));
  }

  private save() {
    const { catalog: json } = this.form.getRawValue();
    if (json) {
      const catalog = toInstance(json, NodeCatalog);
      assign(this.node, { catalog });
    } else {
      delete this.node.catalog;
    }
    this.projectManager.markDirty();
  }

  publish() {
    this.progress.publishing = true;
    this.cd.detectChanges();
    this.http
      .post("nodes", toPlain(this.node))
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.publishing = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: () => {},
        error: (err) => (this.error = err),
      });
  }
}
