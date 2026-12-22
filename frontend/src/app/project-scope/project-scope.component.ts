import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from "@angular/forms";
import { TuiButton, TuiError, TuiInput, TuiNumberFormat } from "@taiga-ui/core";
import { TuiButtonLoading, TuiInputNumber } from "@taiga-ui/kit";
import { delay, finalize } from "rxjs";
import { UI_DELAY } from "src/consts/ui";
import { ConflictError } from "src/models/errors";
import { Project } from "src/models/project";
import { ProjectScope } from "src/models/project-scope";
import { HttpService } from "src/services/http.service";
import { toInstance } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";

// The scope id pattern of backend/models/project-scope.ts.
const SCOPE_ID_PATTERN = /^[a-z0-9_]{5,40}$/;
// The 409 for another Project's scope ID (backend/packages/deploy/claim.ts,
// ADR 0033).
const SCOPE_TAKEN = "This scope ID is used by another Project";

type Field = "id" | "maxConcurrent";

/** A scope ID like the Deploy slug, or "" when the slug makes no valid one. */
function idFromSlug(slug: string | undefined): string {
  const id = (slug ?? "").replace(/-/g, "_");
  return SCOPE_ID_PATTERN.test(id) ? id : "";
}

/**
 * A scope needs both an ID and a whole limit of at least 1; both empty is no
 * scope. A limit without an ID is an error, as saving would drop it (#1092).
 */
function scopeLimit(group: AbstractControl): ValidationErrors | null {
  const { id, maxConcurrent } = group.value;
  if (!id) {
    return maxConcurrent === null ? null : { scopeId: true };
  }
  return Number.isInteger(maxConcurrent) && maxConcurrent > 0
    ? null
    : { scopeLimit: true };
}

/**
 * Edits a Project's concurrency Scope and saves it on its own (ADR 0034): it
 * applies at once to every Launch of the Project's Deploys, with no deploy.
 * Both fields empty save no Scope. Another Project's ID is shown on its field
 * (ADR 0033). Read-only unless `editable`.
 */
@Component({
  selector: "app-project-scope",
  templateUrl: "./project-scope.component.html",
  styleUrls: ["./project-scope.component.scss"],
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiInput,
    TuiInputNumber,
    TuiNumberFormat,
  ],
})
export class ProjectScopeComponent {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpService);
  private readonly destroyRef = inject(DestroyRef);

  readonly project = input.required<Project>();
  /** Whether the user may save it: who may deploy, a locked Project admins. */
  readonly editable = input(false);

  private readonly messages: Record<Field | "taken" | "missing", string> = {
    id: "5–40 characters: lowercase letters, digits and «_».",
    // set by a 409 on save, cleared by editing the ID
    taken: "This scope ID is used by another project: choose another one.",
    // a limit alone
    missing: "Enter an ID for the scope, or clear the limit too.",
    maxConcurrent: "Enter a whole limit of at least 1.",
  };

  readonly form = this.fb.group(
    {
      id: this.fb.control<string>("", Validators.pattern(SCOPE_ID_PATTERN)),
      maxConcurrent: this.fb.control<number | null>(null),
    },
    { validators: scopeLimit },
  );

  readonly saving = signal(false);
  readonly error = signal<Error | null>(null);
  // the Scope as saved, which the form shows again after a save
  private readonly saved = signal<ProjectScope | null>(null);
  /** Whether the Project has a Scope saved, whatever the form holds. */
  readonly hasScope = computed(() => !!this.saved());
  /** The ID suggested while none is saved; only a placeholder, never saved. */
  readonly suggestedId = computed(() =>
    this.editable() && !this.hasScope()
      ? idFromSlug(this.project().pipeline?.deploy?.slug)
      : "",
  );

  constructor() {
    // the form is not a signal: it takes each routed Project's Scope
    effect(() => {
      const scope = this.project().scope ?? null;
      untracked(() => {
        this.saved.set(scope);
        this.reset(scope);
      });
    });
    effect(() => {
      const editable = this.editable();
      untracked(() =>
        editable
          ? this.form.enable({ emitEvent: false })
          : this.form.disable({ emitEvent: false }),
      );
    });
  }

  /** The field's message once it was edited and is invalid, else null. */
  errorOf(field: Field): string | null {
    if (field === "maxConcurrent") {
      return this.form.controls.maxConcurrent.touched &&
        this.form.hasError("scopeLimit")
        ? this.messages[field]
        : null;
    }
    const control = this.form.controls[field];
    if (control.hasError("taken")) {
      return this.messages.taken;
    }
    if (this.form.hasError("scopeId")) {
      return control.touched || this.form.controls.maxConcurrent.touched
        ? this.messages.missing
        : null;
    }
    return control.touched && control.invalid ? this.messages[field] : null;
  }

  save() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { id, maxConcurrent } = this.form.getRawValue();
    const scope = id ? new ProjectScope({ id, maxConcurrent }) : null;
    const project = this.project();

    this.saving.set(true);
    this.http
      .post(`projects/${project._id}/scope`, { scope })
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (response) => {
          const plain = (response as { scope: object | null }).scope;
          const saved = plain ? toInstance(plain, ProjectScope) : null;
          project.scope = saved ?? undefined;
          this.saved.set(saved);
          this.reset(saved);
        },
        // another Project's ID is the field's error, while it still holds it
        error: (err) => {
          const control = this.form.controls.id;
          if (err instanceof ConflictError && err.message === SCOPE_TAKEN) {
            if (control.value === id) {
              control.setErrors({ taken: true });
              control.markAsTouched();
            }
            return;
          }
          this.error.set(err);
        },
      });
  }

  private reset(scope: ProjectScope | null) {
    this.form.reset(
      { id: scope?.id ?? "", maxConcurrent: scope?.maxConcurrent ?? null },
      { emitEvent: false },
    );
  }
}
