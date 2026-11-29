import {
  ChangeDetectorRef,
  Component,
  OnDestroy,
  Renderer2,
  ChangeDetectionStrategy,
} from "@angular/core";
import { FormBuilder, Validators } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import { assign, toPairs } from "lodash";
import { delay, finalize } from "rxjs";
import { AppError } from "src/models/errors";
import { LaunchRequest } from "src/models/launch-request";
import { Project } from "src/models/project";
import { PipelineLaunchedSignal } from "src/models/signals/launch";
import { LaunchRequestChangedSignal } from "src/models/signals/launch-request";
import { HttpService } from "src/services/http.service";
import { SignalsService } from "src/services/signals.service";
import { Primitive } from "src/types/primitive";
import { UI_DELAY } from "src/consts/ui";
import { LaunchValues } from "src/utils/launch-values";
import { httpProjectLaunches, LaunchStarter } from "src/utils/launch-starter";
import { toInstance, toPlain } from "src/utils/models";

@Component({
  selector: "app-project-playground",
  templateUrl: "./project-playground.component.html",
  styleUrls: ["./project-playground.component.scss"],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class ProjectPlaygroundComponent implements OnDestroy {
  progress = { launching: false };
  error!: AppError;

  project!: Project;
  request!: LaunchRequest;
  version: number = 1;

  private readonly starter: LaunchStarter;

  inputsGroup = this.fb.group({});
  form = this.fb.group({
    inputs: this.inputsGroup,
  });

  constructor(
    private fb: FormBuilder,
    http: HttpService,
    private signals: SignalsService,
    private cd: ChangeDetectorRef,
    private route: ActivatedRoute,
    private renderer: Renderer2,
  ) {
    // The Playground edits no Project: the stored one is launched as it is.
    this.starter = new LaunchStarter(httpProjectLaunches(http));
  }

  ngOnInit() {
    this.route.data.subscribe(({ project }) => {
      this.project = project;
      // Playground edits must not leak into the project's stored request.
      this.request = toInstance(
        toPlain(this.project.launchRequest),
        LaunchRequest,
      );
      this.build();
    });

    this.form.valueChanges.subscribe(() => {
      this.fillRequest();
      this.save();
    });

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
  }

  ngOnDestroy() {
    delete (window as unknown as { play?: unknown }).play;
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
    const controls = Object.keys(this.inputsGroup.controls);
    for (const id of controls) {
      this.inputsGroup.removeControl(id, { emitEvent: false });
    }

    const { pipeline, launchRequest } = this.project;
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

    const json = localStorage.getItem(this.project._id);
    if (json) {
      this.form.patchValue(JSON.parse(json), { emitEvent: false });
    }
    this.fillRequest();
  }

  private save() {
    console.log("Save playground form");
    localStorage.setItem(
      this.project._id,
      JSON.stringify(toPlain(this.request)),
    );
  }

  launch() {
    this.progress.launching = true;
    this.cd.detectChanges();

    this.starter
      .start(this.project._id, this.request)
      .pipe(
        delay(UI_DELAY),
        finalize(() => {
          this.progress.launching = false;
          this.cd.detectChanges();
        }),
      )
      .subscribe({
        next: (launch) => this.signals.emit(new PipelineLaunchedSignal(launch)),
        error: (err) => (this.error = err),
      });
  }

  reset() {
    localStorage.removeItem(this.project._id);
    const { pipeline, launchRequest } = this.project;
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
  }
}
