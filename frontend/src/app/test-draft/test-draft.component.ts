import {
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from "@angular/core";
import { FormControl, ReactiveFormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { TuiButton, TuiError, TuiInput } from "@taiga-ui/core";
import { TuiButtonLoading, TuiTextarea } from "@taiga-ui/kit";
import { DatePipe } from "@angular/common";
import { delay, finalize } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { DeployDraft, draftAddress, draftPath } from "src/models/deploy-draft";
import { Launch } from "src/models/launch";
import { Project, accessOf } from "src/models/project";
import { HttpService } from "src/services/http.service";
import { Primitive } from "src/types/primitive";
import { effectiveValue } from "src/utils/launch-values";
import { toInstance } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";

/**
 * Tests a Deploy Draft before it is published (ADR 0021): runs its frozen
 * Pipeline with the inputs given here. Only Piper can: the backend refuses an
 * API token, and the launch names no Deploy.
 */
@Component({
  selector: "app-test-draft",
  templateUrl: "./test-draft.component.html",
  styleUrls: ["./test-draft.component.scss"],
  imports: [
    DatePipe,
    ErrorDialogComponent,
    ReactiveFormsModule,
    RouterLink,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiInput,
    TuiTextarea,
  ],
})
export class TestDraftComponent {
  private readonly http = inject(HttpService);

  readonly draft = input.required<DeployDraft>();
  /** The routed Project the Draft belongs to. */
  readonly project = input<Project>();
  /** Viewers of the Project's Team can't launch, so nor test (ADR 0030). */
  readonly launches = computed(() => accessOf(this.project() ?? null).launch);

  readonly address = computed(() => draftAddress(this.draft()));
  readonly launching = signal(false);
  readonly launch = signal<Launch | null>(null);
  readonly error = signal<Error | null>(null);

  /** The inputs of the test as JSON, like a Deploy call's body. */
  readonly inputs = new FormControl<string>("", { nonNullable: true });
  readonly invalidJson = signal(false);

  constructor() {
    // each routed Draft starts from its own required inputs
    effect(() => {
      const draft = this.draft();
      untracked(() => {
        this.inputs.setValue(JSON.stringify(requiredInputs(draft), null, 2));
        this.launch.set(null);
      });
    });
  }

  run() {
    let inputs: unknown;
    try {
      inputs = JSON.parse(this.inputs.value || "{}");
    } catch {
      this.invalidJson.set(true);
      return;
    }
    this.invalidJson.set(false);
    this.launching.set(true);

    // a late answer for another routed Draft is dropped
    const draft = this.draft();
    const current = () => this.draft() === draft;
    this.http
      .post(`${draftPath(draft)}/launch`, { inputs })
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.launching.set(false)),
      )
      .subscribe({
        next: (json) => {
          if (current()) {
            this.launch.set(toInstance(json as object, Launch));
          }
        },
        error: (err) => {
          if (current()) {
            this.error.set(err);
          }
        },
      });
  }
}

/**
 * The required inputs of the Draft's Pipeline with the values they have. One
 * the tester must send and that has none is `null`, to be filled in.
 */
function requiredInputs({
  pipeline,
  launchRequest,
  strictInputs,
}: DeployDraft) {
  const inputs: Record<string, Primitive | null> = {};
  for (const [key, value] of pipeline?.inputs ?? new Map()) {
    if (value.required) {
      const shown = effectiveValue(
        launchRequest?.inputs?.get(key),
        value.default,
      );
      if (shown !== undefined) {
        inputs[key] = shown;
      } else if (strictInputs) {
        inputs[key] = null;
      }
    }
  }
  return inputs;
}
