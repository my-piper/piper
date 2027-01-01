import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChildren,
} from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import { TuiButton, TuiInput, TuiTextfield } from "@taiga-ui/core";
import {
  TuiButtonLoading,
  TuiChevron,
  TuiSelect,
  TuiTextarea,
} from "@taiga-ui/kit";
import { delay, finalize, map } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { PipelineInput, PipelineOutput } from "src/models/pipeline";
import { accessOf, Project } from "src/models/project";
import {
  Check,
  CHECK_LABELS,
  CheckKind,
  checkKindsOf,
  TestCase,
  TestCaseDraft,
} from "src/models/test-case";
import { HttpService } from "src/services/http.service";
import { Primitive } from "src/types/primitive";
import { LaunchValues } from "src/utils/launch-values";
import { toInstance } from "src/utils/models";
import { EditInputComponent } from "../edit-input/edit-input.component";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";

/** The longest regular expression of a Check (`packages/tests/fit.ts`). */
const MAX_PATTERN_LENGTH = 500;

/** The input types whose value is the URL of a file. */
const FILE_TYPES = new Set(["image", "image[]", "archive", "audio", "video"]);

/** The choice of a Check's kind that leaves the output unchecked. */
export const NOT_CHECKED = "none";
type KindChoice = CheckKind | typeof NOT_CHECKED;

const KIND_LABELS: Record<KindChoice, string> = {
  [NOT_CHECKED]: "Not checked",
  ...CHECK_LABELS,
};

type CheckForm = FormGroup<{
  kind: FormControl<KindChoice>;
  expected: FormControl<Primitive | null>;
}>;

function isEmpty(value: unknown) {
  return value === undefined || value === null || value === "";
}

/**
 * The editor of a Test Case (ADR 0040): its name, a value for each input of
 * the Project's pipeline, and one Check per output. A new case when the route
 * resolved none. Whoever can't change the Project's tests sees a stored case
 * read-only and, in place of a new one, the reason.
 */
@Component({
  selector: "app-test-case",
  templateUrl: "./test-case.component.html",
  styleUrls: ["./test-case.component.scss"],
  imports: [
    EditInputComponent,
    ErrorDialogComponent,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiChevron,
    TuiInput,
    TuiSelect,
    TuiTextarea,
    TuiTextfield,
  ],
})
export class TestCaseComponent {
  private readonly http = inject(HttpService);
  private readonly destroyRef = inject(DestroyRef);

  /** The routed Project the case belongs to. */
  readonly project = input.required<Project>();
  /** The case to edit; absent for a new one. */
  readonly testCase = input<TestCase>();

  /** The stored case, once saved. */
  readonly saved = output<TestCase>();
  readonly cancelled = output<void>();

  readonly canEdit = computed(() => accessOf(this.project()).editTests);
  /**
   * Why no case can be added, shown in place of the form: "Save as test case"
   * on a Launch leads here without knowing the user's access to the Project.
   */
  readonly refusal = computed(() => {
    if (this.testCase() || this.canEdit()) {
      return null;
    }
    return accessOf(this.project()).locked
      ? "This project is locked: only an admin can change its tests."
      : "You can only view this project.";
  });

  readonly saving = signal(false);
  /** Read by the routed dialog: Esc keeps it open during a save. */
  get progress() {
    return { saving: this.saving() };
  }
  readonly error = signal<Error | null>(null);

  readonly name = new FormControl("", {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(100)],
  });
  readonly description = new FormControl("", {
    nonNullable: true,
    validators: [Validators.maxLength(1000)],
  });
  readonly inputsGroup = new FormGroup<
    Record<string, FormControl<Primitive | null>>
  >({});
  readonly checksGroup = new FormGroup<Record<string, CheckForm>>({});
  readonly form = new FormGroup({
    name: this.name,
    description: this.description,
    inputs: this.inputsGroup,
    checks: this.checksGroup,
  });

  /** The pipeline's inputs, in their order. */
  readonly inputs = signal<{ key: string; input: PipelineInput }[]>([]);
  /** The pipeline's outputs with the kinds of Check each takes. */
  readonly outputs = signal<
    { key: string; output: PipelineOutput; kinds: KindChoice[] }[]
  >([]);
  /** The chosen kind by output: the form changes outside the template. */
  readonly kinds = signal<Record<string, KindChoice>>({});
  /** What the case names that the pipeline no longer has. */
  readonly gone = signal<string[]>([]);

  private readonly editors = viewChildren(EditInputComponent);

  /** Whether a canvas or launch value filled a file input: it may expire. */
  readonly filledFiles = signal(false);

  readonly kindLabel = (kind: KindChoice) => KIND_LABELS[kind] ?? "";

  /**
   * The Launch a new case is drafted from (`?launch=<id>`, "Save as test
   * case"); none for an empty new case.
   */
  private readonly launch = toSignal(
    inject(ActivatedRoute).queryParamMap.pipe(
      map((query) => query.get("launch")),
    ),
    { initialValue: null },
  );
  /** Whether the Launch's draft is still being read. */
  readonly drafting = signal(false);
  /** Whether the Launch's draft filled the form. */
  readonly fromLaunch = signal(false);
  /** Counts the builds: a draft answered for an earlier one is dropped. */
  private built = 0;

  constructor() {
    effect(() => {
      const project = this.project();
      const testCase = this.testCase();
      const canEdit = this.canEdit();
      const launch = this.launch();
      untracked(() => {
        this.build(project, testCase);
        if (canEdit) {
          this.form.enable({ emitEvent: false });
        } else {
          this.form.disable({ emitEvent: false });
        }
        this.fromLaunch.set(false);
        // a draft asked for the form as it was is dropped
        this.built++;
        this.drafting.set(false);
        if (!testCase && launch && canEdit) {
          this.draftFrom(launch, project);
        }
      });
    });
  }

  /** Fills a new case from an ended Launch of the Project. */
  private draftFrom(launch: string, project: Project) {
    const built = this.built;
    // what the draft fills waits for it: an edit made meanwhile would be
    // overwritten, and a save would store a case without its checks
    this.drafting.set(true);
    this.inputsGroup.disable({ emitEvent: false });
    this.checksGroup.disable({ emitEvent: false });
    /** Ends the wait, unless the form was built again since. */
    const current = () => {
      if (built !== this.built) {
        return false;
      }
      this.drafting.set(false);
      this.inputsGroup.enable({ emitEvent: false });
      this.checksGroup.enable({ emitEvent: false });
      return true;
    };
    this.http
      .get(`launches/${launch}/test-case`)
      .pipe(
        map((json) => toInstance(json as object, TestCaseDraft)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (draft) => {
          // a form built again since, or another Project's launch: not this one
          if (!current() || draft.project !== project._id) {
            return;
          }
          // into the controls the view is bound to: a rebuild replaces them
          for (const [key, value] of draft.inputs ?? []) {
            this.inputsGroup.controls[key]?.setValue(value);
          }
          const kinds = { ...this.kinds() };
          for (const { output, kind, expected } of draft.checks ?? []) {
            const check = this.checksGroup.controls[output];
            const allowed = this.outputs().find((o) => o.key === output)?.kinds;
            if (!check || !allowed?.includes(kind)) {
              continue;
            }
            check.controls.kind.setValue(kind);
            check.controls.expected.setValue(expected ?? null);
            kinds[output] = kind;
          }
          this.kinds.set(kinds);
          this.form.markAsDirty();
          this.fromLaunch.set(true);
          // a file among them is a launch's: say what saving does with it
          this.filledFiles.set(
            this.inputs().some(
              ({ key, input }) =>
                FILE_TYPES.has(input.type) &&
                !isEmpty(this.inputsGroup.controls[key].value),
            ),
          );
        },
        error: (err) => {
          if (current()) {
            this.error.set(err);
          }
        },
      });
  }

  private build({ pipeline }: Project, testCase?: TestCase) {
    for (const group of [this.inputsGroup, this.checksGroup]) {
      for (const key of Object.keys(group.controls)) {
        (group as FormGroup).removeControl(key, { emitEvent: false });
      }
    }
    this.name.reset(testCase?.name ?? "");
    this.description.reset(testCase?.description ?? "");

    const inputs = [...(pipeline?.inputs ?? new Map<string, PipelineInput>())]
      .map(([key, input]) => ({ key, input }))
      .sort((a, b) => (a.input.order ?? 0) - (b.input.order ?? 0));
    for (const { key, input } of inputs) {
      this.inputsGroup.addControl(
        key,
        new FormControl<Primitive | null>(
          testCase?.inputs?.get(key) ??
            // a switch has no empty state: what it shows is what is sent
            (input.type === "boolean" ? input.default === true : null),
          input.required ? [Validators.required] : [],
        ),
        { emitEvent: false },
      );
    }
    this.inputs.set(inputs);

    const checks = new Map(
      (testCase?.checks ?? []).map((check) => [check.output, check]),
    );
    const outputs = [
      ...(pipeline?.outputs ?? new Map<string, PipelineOutput>()),
    ]
      .map(([key, output]) => ({
        key,
        output,
        kinds: [NOT_CHECKED, ...checkKindsOf(output.type)] as KindChoice[],
      }))
      .sort((a, b) => (a.output.order ?? 0) - (b.output.order ?? 0));
    const kinds: Record<string, KindChoice> = {};
    for (const { key, kinds: allowed } of outputs) {
      const check = checks.get(key);
      // a kind the output's type no longer takes starts as unchecked
      const kind =
        check && allowed.includes(check.kind) ? check.kind : NOT_CHECKED;
      kinds[key] = kind;
      this.checksGroup.addControl(
        key,
        new FormGroup({
          kind: new FormControl<KindChoice>(kind, { nonNullable: true }),
          expected: new FormControl<Primitive | null>(
            kind === NOT_CHECKED ? null : (check?.expected ?? null),
          ),
        }),
        { emitEvent: false },
      );
    }
    this.outputs.set(outputs);
    this.kinds.set(kinds);

    this.gone.set([
      ...[...(testCase?.inputs?.keys() ?? [])]
        .filter((key) => !pipeline?.inputs?.has(key))
        .map((key) => `input «${key}»`),
      ...[...checks.keys()]
        .filter((key) => !pipeline?.outputs?.has(key))
        .map((key) => `output «${key}»`),
    ]);
  }

  /** The kind changed: the expected value of another kind doesn't carry over. */
  kindChanged(key: string) {
    const check = this.checksGroup.controls[key];
    const type = this.outputs().find((o) => o.key === key)?.output.type;
    // a switch has no empty state: it starts as the value it shows
    check.controls.expected.reset(
      type === "boolean" && check.controls.kind.value === "equals"
        ? false
        : null,
    );
    this.kinds.update((kinds) => ({
      ...kinds,
      [key]: check.controls.kind.value,
    }));
  }

  /** The type of the field that edits a Check's expected value. */
  expectedType(output: PipelineOutput, kind: KindChoice) {
    return kind === "equals" ? output.type : "string";
  }

  /** Takes the canvas value, or else the default, of every input. */
  fillFromCanvas() {
    const { pipeline, launchRequest } = this.project();
    const values = new LaunchValues(pipeline, launchRequest);
    let files = false;
    for (const { key, input } of this.inputs()) {
      const value = values.pipelineInput(key);
      this.inputsGroup.controls[key].setValue(
        value ?? (input.type === "boolean" ? false : null),
      );
      files ||= FILE_TYPES.has(input.type) && !isEmpty(value);
    }
    this.filledFiles.set(files);
    this.inputsGroup.markAsDirty();
  }

  /**
   * What is wrong with the Checks, by the backend's rules
   * (`packages/tests/fit.ts`); null when they can be saved.
   */
  private checksProblem(): string | null {
    if (this.editors().some((editor) => editor.uploading())) {
      return "A file is still uploading: save once it is done.";
    }
    // such a field keeps its last valid value, not the text it shows
    if (this.editors().some((editor) => editor.jsonError())) {
      return "A JSON value doesn't parse: correct it before saving.";
    }
    for (const { key, output } of this.outputs()) {
      const { kind, expected } = this.checksGroup.controls[key].controls;
      if (kind.value === NOT_CHECKED || kind.value === "produced") {
        continue;
      }
      const title = output.title || key;
      // `false` and 0 are values to compare with
      if (isEmpty(expected.value)) {
        return `The check of «${title}» needs an expected value.`;
      }
      if (kind.value === "matches") {
        const pattern = String(expected.value);
        if (pattern.length > MAX_PATTERN_LENGTH) {
          return `The regular expression of «${title}» is longer than ${MAX_PATTERN_LENGTH} characters.`;
        }
        try {
          new RegExp(pattern);
        } catch {
          return `The regular expression of «${title}» is invalid.`;
        }
      }
    }
    return null;
  }

  /** Why the Checks can't be saved, shown after a refused save. */
  readonly problem = signal<string | null>(null);

  save() {
    if (this.drafting()) {
      return;
    }
    this.form.markAllAsTouched();
    this.problem.set(this.checksProblem());
    if (this.form.invalid || this.problem()) {
      return;
    }

    const inputs: Record<string, Primitive> = {};
    for (const [key, { value }] of Object.entries(this.inputsGroup.controls)) {
      if (!isEmpty(value)) {
        inputs[key] = value as Primitive;
      }
    }
    const checks = Object.entries(this.checksGroup.controls)
      .filter(([, check]) => check.controls.kind.value !== NOT_CHECKED)
      .map(([output, { controls }]) => {
        const kind = controls.kind.value as CheckKind;
        return new Check({
          output,
          kind,
          ...(kind === "produced"
            ? {}
            : { expected: controls.expected.value as Primitive }),
        });
      });
    const body = {
      name: this.name.value.trim(),
      description: this.description.value.trim(),
      inputs,
      checks,
    };

    const path = `projects/${this.project()._id}/test-cases`;
    const stored = this.testCase();
    this.saving.set(true);
    (stored
      ? this.http.put(`${path}/${stored._id}`, body)
      : this.http.post(path, body)
    )
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.saving.set(false)),
        map((json) => toInstance(json as object, TestCase)),
      )
      .subscribe({
        next: (testCase) => this.saved.emit(testCase),
        error: (err) => this.error.set(err),
      });
  }
}
