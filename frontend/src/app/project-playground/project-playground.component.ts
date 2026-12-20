import {
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  Renderer2,
  signal,
  effect,
  untracked,
  input,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FormBuilder, Validators, ReactiveFormsModule } from "@angular/forms";
import { assign, toPairs } from "lodash";
import { delay, finalize } from "rxjs";
import { AppError } from "src/models/errors";
import { LaunchRequest } from "src/models/launch-request";
import { Project, accessOf } from "src/models/project";
import { PipelineLaunchedSignal } from "src/models/signals/launch";
import { LaunchRequestChangedSignal } from "src/models/signals/launch-request";
import { HttpService } from "src/services/http.service";
import { SignalsService } from "src/services/signals.service";
import { Primitive } from "src/types/primitive";
import { UI_DELAY } from "src/consts/ui";
import { LaunchValues } from "src/utils/launch-values";
import { httpProjectLaunches, LaunchStarter } from "src/utils/launch-starter";
import { toInstance, toPlain } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { TuiIcon, TuiButton, TuiHint } from "@taiga-ui/core";
import { EditInputComponent } from "../edit-input/edit-input.component";
import { TuiButtonLoading } from "@taiga-ui/kit";
import { KeyValuePipe } from "@angular/common";
import { I18nPipe } from "src/pipes/i18n.pipe";
import { MarkdownPipe } from "src/pipes/markdown";
import { OrderByPipe } from "src/pipes/order-by";
import { PiperIconPipe } from "src/pipes/piper-icon";

@Component({
  selector: "app-project-playground",
  templateUrl: "./project-playground.component.html",
  styleUrls: ["./project-playground.component.scss"],
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    TuiIcon,
    TuiButton,
    EditInputComponent,
    TuiButtonLoading,
    KeyValuePipe,
    I18nPipe,
    MarkdownPipe,
    OrderByPipe,
    PiperIconPipe,
    TuiHint,
  ],
})
export class ProjectPlaygroundComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly signals = inject(SignalsService);
  private readonly renderer = inject(Renderer2);
  private readonly destroyRef = inject(DestroyRef);

  readonly launching = signal(false);
  readonly error = signal<AppError | null>(null);

  readonly project = input.required<Project>();
  /** Whether the user may launch the project (ADR 0030). */
  readonly launches = computed(() => accessOf(this.project()).launch);
  request!: LaunchRequest;

  // The Playground edits no Project: the stored one is launched as it is.
  private readonly starter = new LaunchStarter(
    httpProjectLaunches(inject(HttpService)),
  );

  inputsGroup = this.fb.group({});
  form = this.fb.group({
    inputs: this.inputsGroup,
  });

  /** Counts the form's status changes and resets, which the form is not a signal for. */
  private readonly checks = signal(0);
  /**
   * Whether the form can be launched. Controls are rebuilt and filled in
   * code, and by `window.play` from outside Angular, so the view reads the
   * validity from here instead of the form. The effect that rebuilds the form
   * for a project runs before this view reads it.
   */
  readonly valid = computed(() => {
    this.project();
    this.checks();
    return this.form.valid;
  });

  constructor() {
    // the form is not a signal: it takes each routed project
    effect(() => {
      const project = this.project();
      untracked(() => {
        // Playground edits must not leak into the project's stored request.
        this.request = toInstance(
          toPlain(project.launchRequest),
          LaunchRequest,
        );
        this.build();
      });
    });
  }

  ngOnInit() {
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.fillRequest();
        this.save();
      });
    this.form.statusChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.checks.update((n) => n + 1));

    this.renderer.setProperty(
      window,
      "play",
      (data: object, element?: HTMLElement) => {
        this.inputsGroup.patchValue(data);
        if (element) {
          if (element instanceof HTMLButtonElement) {
            this.renderer.addClass(element, "busy");
            this.renderer.setProperty(element, "disabled", true);

            setTimeout(() => {
              this.renderer.removeClass(element, "busy");
              this.renderer.setProperty(element, "disabled", false);
            }, 1_000);
          }
        }
      },
    );
    this.destroyRef.onDestroy(
      () => delete (window as unknown as { play?: unknown }).play,
    );
  }

  private fillRequest() {
    const { inputs } = this.form.getRawValue();
    assign(this.request, {
      options: {
        bucket: "artefacts",
      },
      inputs: new Map(toPairs(inputs)),
    });
    this.signals.emit(new LaunchRequestChangedSignal());
  }

  private build() {
    const project = this.project();
    const controls = Object.keys(this.inputsGroup.controls);
    for (const id of controls) {
      this.inputsGroup.removeControl(id, { emitEvent: false });
    }

    const { pipeline, launchRequest } = project;
    const values = new LaunchValues(pipeline, launchRequest);
    if (pipeline.inputs) {
      for (const [k, input] of pipeline.inputs) {
        const control = this.fb.control<Primitive>(
          null,
          input.required ? [Validators.required] : [],
        );
        const value = values.pipelineInput(k);
        if (value != null) {
          control.setValue(value);
        }

        this.inputsGroup.addControl(k, control, { emitEvent: false });
      }
    }

    const json = localStorage.getItem(project._id);
    if (json) {
      this.form.patchValue(JSON.parse(json), { emitEvent: false });
    }
    this.fillRequest();
  }

  private save() {
    console.log("Save playground form");
    localStorage.setItem(
      this.project()._id,
      JSON.stringify(toPlain(this.request)),
    );
  }

  launch() {
    this.launching.set(true);

    this.starter
      .start(this.project()._id, this.request)
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.launching.set(false)),
      )
      .subscribe({
        next: (launch) => this.signals.emit(new PipelineLaunchedSignal(launch)),
        error: (err) => this.error.set(err),
      });
  }

  reset() {
    const project = this.project();
    localStorage.removeItem(project._id);
    const { pipeline, launchRequest } = project;
    const values = new LaunchValues(pipeline, launchRequest);
    const state: { [key: string]: Primitive } = {};
    if (pipeline.inputs) {
      for (const [k, input] of pipeline.inputs) {
        const value = values.pipelineInput(k);
        if (value !== undefined) {
          switch (input.type) {
            case "boolean":
              state[k] = !!value;
              break;
            case "integer":
            case "float":
            case "string":
            default:
              state[k] = value;
          }
        } else {
          state[k] = null;
        }
      }
    }

    this.inputsGroup.setValue(state, { emitEvent: false });
    this.fillRequest();
    this.checks.update((n) => n + 1);
  }
}
