import {
  Component,
  computed,
  effect,
  inject,
  linkedSignal,
} from "@angular/core";
import { rxResource, toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { delay, map } from "rxjs";
import { AppError } from "src/models/errors";
import { NodePackage } from "src/models/node-package";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import type { editor } from "monaco-editor";
import * as YAML from "yaml";
import { TuiButton, TuiLoader, TuiNotification } from "@taiga-ui/core";
import { CopyToClipboardDirective } from "../../../directives/copy-clipboard.directive";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";
import { I18nPipe } from "src/pipes/i18n.pipe";

@Component({
  selector: "app-export-package",
  templateUrl: "./export-package.component.html",
  styleUrls: ["./export-package.component.scss"],
  imports: [
    TuiButton,
    CopyToClipboardDirective,
    TuiLoader,
    MonacoEditorModule,
    ReactiveFormsModule,
    I18nPipe,
    TuiNotification,
  ],
})
export class ExportPackageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpService);

  private readonly nodePackage = toSignal(
    this.route.data.pipe(
      map(({ nodePackage }) => nodePackage as NodePackage | undefined),
    ),
  );

  /** The package's YAML as the API exports it. */
  readonly source = rxResource({
    params: () => this.nodePackage()?._id,
    stream: ({ params: id }) =>
      this.http
        .get(`node-packages/${id}/export`, {}, { responseType: "text" })
        .pipe(
          delay(UI_DELAY),
          map((yaml) => yaml as string),
        ),
  });

  readonly yaml = computed(() =>
    this.source.hasValue() ? this.source.value() : "",
  );

  readonly nodes = computed(() => {
    const yaml = this.yaml();
    if (!yaml) {
      return [];
    }
    let nodes: Record<string, { title?: string }> = {};
    try {
      nodes = (YAML.parse(yaml) ?? {}).nodes ?? {};
    } catch {
      // the YAML and the Copy button stay usable without the node list
      return [];
    }
    return Object.entries(nodes).map(([id, node]) => ({
      id,
      title: node?.title,
    }));
  });

  /** The load error until the user dismisses it. */
  readonly error = linkedSignal<AppError | null>(
    () => (this.source.error() as AppError | undefined) ?? null,
  );

  /** Feeds the read-only Monaco editor, which only takes a form control. */
  readonly yamlControl = new FormControl("");
  readonly editorOptions: editor.IStandaloneEditorConstructionOptions = {
    language: "yaml",
    readOnly: true,
    domReadOnly: true,
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    ariaLabel: $localize`:@@label.package_yaml:Package YAML`,
  };

  constructor() {
    effect(() => this.yamlControl.setValue(this.yaml()));
  }
}
