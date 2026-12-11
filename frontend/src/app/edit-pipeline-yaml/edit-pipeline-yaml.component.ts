import {
  Component,
  DestroyRef,
  OnInit,
  signal,
  effect,
  untracked,
  input,
  inject,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import { plainToInstance } from "class-transformer";
import assign from "lodash/assign";
import { HIDDEN_STRING, V1_HIDDEN_STRING } from "src/consts/core";
import { Project } from "src/models/project";
import { validatePipeline } from "src/schemas/validators";
import { ProjectManager } from "src/services/project.manager";
import { toPlain } from "src/utils/models";
import { renameV1Variables, v1VariableName } from "src/utils/v1-variables";
import * as YAML from "yaml";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { MonacoEditorModule } from "ngx-monaco-editor-v2";
import { TuiTabs } from "@taiga-ui/kit";
import { TuiButton } from "@taiga-ui/core";
import { NgTemplateOutlet } from "@angular/common";
import { SubmitButtonDirective } from "../../directives/submit-button.directive";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const objectsOrMissing = (value: unknown) =>
  value === undefined ||
  (isObject(value) && Object.values(value).every(isObject));

/**
 * What the launch request and the Environment must look like before they
 * replace the project's: objects, whose `nodes` and `variables` are objects.
 * The launch request schema is stricter than what the app itself writes, so
 * only the shape the models and `LaunchValues.sanitize` rely on is checked.
 */
function shapeErrors(launchRequest: unknown, environment: unknown): string[] {
  const errors: string[] = [];
  if (!isObject(launchRequest)) {
    errors.push("launch request must be an object");
  } else {
    for (const key of ["inputs", "nodes"]) {
      const value = launchRequest[key];
      if (value !== undefined && !isObject(value)) {
        errors.push(`launch request /${key} must be an object`);
      }
    }
    if (!objectsOrMissing(launchRequest["nodes"])) {
      errors.push("launch request /nodes must hold objects");
    }
  }
  if (!isObject(environment)) {
    errors.push("environment must be an object");
  } else if (
    environment["variables"] !== undefined &&
    !isObject(environment["variables"])
  ) {
    errors.push("environment /variables must be an object");
  }
  return errors;
}

@Component({
  selector: "app-edit-pipeline-yaml",
  host: {
    "(window:beforeunload)": "onBeforeUnload($event)",
  },
  templateUrl: "./edit-pipeline-yaml.component.html",
  styleUrls: ["./edit-pipeline-yaml.component.scss"],
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    MonacoEditorModule,
    NgTemplateOutlet,
    TuiButton,
    SubmitButtonDirective,
    TuiTabs,
  ],
})
export class EditPipelineYamlComponent implements OnInit {
  private readonly projectManager = inject(ProjectManager);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);

  readonly project = input.required<Project>();
  readonly error = signal<Error | null>(null);

  /** Editor shown: pipeline, launch request or environment. */
  readonly activeTab = signal(0);

  form = this.fb.group({
    pipeline: this.fb.control<string | null>(null, [Validators.required]),
    launchRequest: this.fb.control<string | null>(null, [Validators.required]),
    environment: this.fb.control<string | null>(null, [Validators.required]),
  });

  // The text last loaded into or saved from the editors.
  private applied = this.form.getRawValue();

  /** The editors hold text that Save has not applied to the project. */
  get unsaved(): boolean {
    const current = this.form.getRawValue();
    return (Object.keys(current) as (keyof typeof current)[]).some(
      (key) => current[key] !== this.applied[key],
    );
  }

  constructor() {
    // the editors are not signals: they take each routed project
    effect(() => {
      this.project();
      untracked(() => this.build());
    });
  }

  ngOnInit() {
    // Saving sanitizes the project (and may change it elsewhere): show what
    // the project now holds, unless text was typed that Save hasn't applied.
    this.projectManager.updates
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.unsaved) {
          this.build();
        }
      });
  }

  private build() {
    const { pipeline, launchRequest, environment } = this.project();
    this.form.setValue(
      {
        pipeline: YAML.stringify(toPlain(pipeline), {
          lineWidth: 0,
        }),
        launchRequest: JSON.stringify(toPlain(launchRequest || {}), null, "  "),
        environment: JSON.stringify(toPlain(environment || {}), null, "  "),
      },
      { emitEvent: false },
    );
    this.applied = this.form.getRawValue();
  }

  onBeforeUnload(event: BeforeUnloadEvent) {
    if (this.unsaved) {
      event.preventDefault();
      event.returnValue = "";
    }
  }

  save() {
    // Parse and validate everything before touching the project, so an
    // invalid edit never partially replaces the current graph.
    let plain: { pipeline: object; launchRequest: object; environment: object };
    try {
      const { pipeline, launchRequest, environment } = this.form.getRawValue();
      plain = {
        pipeline: YAML.parse(<string>pipeline),
        launchRequest: JSON.parse(<string>launchRequest),
        environment: JSON.parse(<string>environment),
      };
    } catch (e) {
      this.error.set(e as Error);
      return;
    }

    if (!validatePipeline(plain.pipeline)) {
      const details = (validatePipeline.errors || []).map((e) =>
        [e.instancePath || "/", e.message].join(" "),
      );
      this.error.set(
        new Error(
          [
            $localize`:@@message.pipeline_schema_invalid:Pipeline schema invalid`,
            ...details,
          ].join("\n"),
        ),
      );
      return;
    }

    const shape = shapeErrors(plain.launchRequest, plain.environment);
    if (shape.length > 0) {
      this.error.set(
        new Error(
          [
            $localize`:@@message.launch_request_or_environment_invalid:Launch request or environment invalid`,
            ...shape,
          ].join("\n"),
        ),
      );
      return;
    }

    this.error.set(null);
    const shown = this.project().environment?.variables;
    renameV1Variables(
      plain.environment,
      (name) =>
        (plain.environment as { variables?: Record<string, unknown> })
          .variables?.[name] !== shown?.get(name),
    );
    this.resolveSecretPlaceholders(plain.environment);
    const { pipeline, launchRequest, environment } = plainToInstance(
      Project,
      plain,
    );

    assign(this.project(), {
      title: pipeline.name,
      pipeline,
      launchRequest,
      environment,
    });
    this.applied = this.form.getRawValue();
    this.projectManager.markDirty();
  }

  /**
   * A placeholder in place of a Secret Variable's value, the current one or
   * Piper v1's from a pasted v1 Environment, keeps the stored secret; under a
   * name with no stored secret it is no value. The server applies the same
   * rule, so the project stays as it will be saved.
   */
  private resolveSecretPlaceholders(environment: {
    variables?: Record<string, unknown>;
  }) {
    const variables = environment?.variables ?? {};
    const stored = this.project().environment?.variables;
    for (const [name, value] of Object.entries(variables)) {
      if (value !== HIDDEN_STRING && value !== V1_HIDDEN_STRING) {
        continue;
      }
      // the server renames a stored Variable that still has its v1 name
      const secret =
        stored?.get(name) ?? stored?.get(v1VariableName(name) ?? name);
      if (secret === HIDDEN_STRING) {
        variables[name] = HIDDEN_STRING;
      } else {
        delete variables[name];
      }
    }
  }
}
