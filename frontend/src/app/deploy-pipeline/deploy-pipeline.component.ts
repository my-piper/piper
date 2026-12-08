import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  untracked,
  input,
  WritableSignal,
} from "@angular/core";
import { rxResource, takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  AbstractControl,
  FormBuilder,
  ValidationErrors,
  ValidatorFn,
  Validators,
  ReactiveFormsModule,
} from "@angular/forms";
import { RouterLink } from "@angular/router";
import {
  TuiDialogService,
  TuiNumberFormat,
  TuiButton,
  TuiIcon,
  TuiLoader,
  TuiDropdown,
  TuiInput,
  TuiError,
  TuiHint,
} from "@taiga-ui/core";
import escape from "lodash/escape";
import { TUI_CONFIRM, type TuiConfirmData } from "@taiga-ui/kit";
import {
  Observable,
  concatMap,
  debounceTime,
  delay,
  filter,
  finalize,
  map,
} from "rxjs";
import { Deploy } from "src/models/deploy";
import { DeployDraft, draftAddress, draftPath } from "src/models/deploy-draft";
import { DeployConfig } from "src/models/deploy-config";
import { Project } from "src/models/project";
import { RunScope } from "src/models/run-scope";
import { User, UserRole } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { MeManager } from "src/services/me.service";
import { ProjectManager } from "src/services/project.manager";
import { UI_DELAY } from "src/consts/ui";
import { Languages } from "src/enums/languages";
import { confirmDelete } from "src/utils/confirm-delete";
import { getLabel } from "src/utils/i18n";
import { toInstance, toPlain } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import { MaskitoDirective } from "@maskito/angular";
import {
  TuiSwitch,
  TuiButtonLoading,
  TuiInputNumber,
  TuiTextarea,
} from "@taiga-ui/kit";
import { TuiTable } from "@taiga-ui/addon-table";
import { DatePipe } from "@angular/common";

// The patterns of the Deploy definition in backend/schemas/pipeline.json.
const PREFIX_PATTERN = /^[a-z0-9\-_.]{3,15}$/;
const SLUG_PATTERN = /^[a-z0-9\-_]{5,40}$/;
const SCOPE_ID_PATTERN = /^[a-z0-9_]{5,40}$/;
// The length of What is changed once trimmed (backend/models/deploy-request.ts).
const WHAT_IS_CHANGED_MIN = 10;
const WHAT_IS_CHANGED_MAX = 1000;

type Field = "prefix" | "slug" | "scope.id" | "scope.maxConcurrent";

/** A scope with an ID needs its limit; without an ID there is no scope. */
function scopeLimit(group: AbstractControl): ValidationErrors | null {
  const { id, maxConcurrent } = group.value;
  if (!id) {
    return null;
  }
  return maxConcurrent > 0 ? null : { scopeLimit: true };
}

/**
 * Required text of `min`..`max` characters once trimmed, with the errors (and
 * so the messages) of `Validators.required`, `minLength` and `maxLength`.
 * Characters are code points, as the backend's `@Length` counts them: an
 * emoji is one, not two UTF-16 units.
 */
function trimmedLength(min: number, max: number): ValidatorFn {
  return ({ value }: AbstractControl): ValidationErrors | null => {
    const actualLength = [...String(value ?? "").trim()].length;
    if (!actualLength) {
      return { required: true };
    }
    if (actualLength < min) {
      return { minlength: { requiredLength: min, actualLength } };
    }
    if (actualLength > max) {
      return { maxlength: { requiredLength: max, actualLength } };
    }
    return null;
  };
}

/** The user's own Deploy prefix (`GET /api/me`), their `_id` until loaded. */
function ownPrefix(user: User | null | undefined): string {
  return user?.prefix ?? user?._id ?? "";
}

/**
 * Edits the Pipeline's Deploy config (saved into the Project) and deploys it
 * with what the deploy changes, which only the Deploy keeps, or saves it as a
 * Draft to publish after review (ADR 0021); lists the Project's Drafts and
 * Deploys, publishes and deletes them. Only admins type a prefix; others
 * keep the Project's address or claim a new one under their own prefix or
 * none, a short address (`checkAddress` in backend/packages/deploy/claim.ts).
 */
@Component({
  selector: "app-deploy-pipeline",
  templateUrl: "./deploy-pipeline.component.html",
  styleUrls: ["./deploy-pipeline.component.scss"],
  imports: [
    ErrorDialogComponent,
    RoutedDialogComponent,
    ReactiveFormsModule,
    MaskitoDirective,
    TuiNumberFormat,
    TuiSwitch,
    TuiButton,
    TuiButtonLoading,
    RouterLink,
    TuiIcon,
    TuiLoader,
    DatePipe,
    TuiDropdown,
    TuiInput,
    TuiError,
    TuiInputNumber,
    TuiTextarea,
    TuiTable,
    TuiHint,
  ],
})
export class DeployPipelineComponent implements OnInit {
  private readonly me = inject(MeManager);
  private readonly fb = inject(FormBuilder);
  private readonly projectManager = inject(ProjectManager);
  private readonly http = inject(HttpService);
  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly messages: Record<Field, string> = {
    prefix: $localize`:@@message.deploy_prefix_format:3–15 characters: lowercase letters, digits, «-», «_» and «.».`,
    slug: $localize`:@@message.deploy_slug_format:5–40 characters: lowercase letters, digits, «-» and «_».`,
    "scope.id": $localize`:@@message.deploy_scope_id_format:5–40 characters: lowercase letters, digits and «_».`,
    "scope.maxConcurrent": $localize`:@@message.deploy_scope_limit:Enter a limit of at least 1.`,
  };

  readonly project = input.required<Project>();

  private readonly loaded = rxResource({
    params: () => this.project()?._id,
    stream: ({ params: id }) =>
      this.http.get(`projects/${id}/deploys`).pipe(
        delay(UI_DELAY),
        map((arr) => (arr as object[]).map((e) => toInstance(e, Deploy))),
      ),
  });
  /**
   * The current version of each of the Project's Deploys, on the first page
   * of versions (ADR 0023): Delete removes a whole address, so older versions
   * stay out of this table until it lists versions (#787). A reload keeps
   * them listed until it answers.
   */
  readonly deploys = computed(() =>
    this.loaded.hasValue() ? this.loaded.value().filter((d) => d.current) : [],
  );

  private readonly loadedDrafts = rxResource({
    params: () => this.project()?._id,
    stream: ({ params: id }) =>
      this.http.get(`projects/${id}/drafts`).pipe(
        delay(UI_DELAY),
        map((arr) => (arr as object[]).map((e) => toInstance(e, DeployDraft))),
      ),
  });
  /** The Project's Drafts awaiting publish, newest first. */
  readonly drafts = computed(() =>
    this.loadedDrafts.hasValue() ? this.loadedDrafts.value() : [],
  );
  /** Whether the Drafts failed to load: the section says so and retries. */
  readonly draftsFailed = computed(() => !!this.loadedDrafts.error());

  reloadDrafts() {
    this.loadedDrafts.reload();
  }

  readonly progress = {
    loading: this.loaded.isLoading,
    deploying: signal(false),
    drafting: signal(false),
    // IDs of the Deploys being removed
    removing: signal(new Set<string>()),
    // IDs of the Drafts being published or discarded
    publishing: signal(new Set<string>()),
  };
  readonly error = signal<Error | null>(null);

  private readonly user = this.me.current;

  form = this.fb.group({
    prefix: this.fb.control<string>("", Validators.pattern(PREFIX_PATTERN)),
    slug: this.fb.control<string>("", [
      Validators.required,
      Validators.pattern(SLUG_PATTERN),
    ]),
    scope: this.fb.group(
      {
        id: this.fb.control<string>("", Validators.pattern(SCOPE_ID_PATTERN)),
        activated: this.fb.control<boolean>(false),
        maxConcurrent: this.fb.control<number | null>(null),
      },
      { validators: scopeLimit },
    ),
  });

  // A non-admin's switch to a short address, a Deploy without a prefix
  // (ADR 0022); outside `form`, which keeps the prefix itself.
  short = this.fb.control<boolean>(false);

  // Outside `form`: the Pipeline does not keep it, and an empty one must not
  // keep the config from being saved.
  whatIsChanged = this.fb.control<string>(
    "",
    trimmedLength(WHAT_IS_CHANGED_MIN, WHAT_IS_CHANGED_MAX),
  );

  readonly admin = computed(
    () => !!this.user()?.roles?.includes(UserRole.admin),
  );

  constructor() {
    // the form is not a signal: it takes each routed project
    effect(() => {
      this.project();
      untracked(() => this.build());
    });
    // A user remembered from before #592 has no `prefix` until `/api/me`
    // answers: the default follows it while nobody has changed the field.
    // The form is not a signal, so an effect hands it the user; the view
    // renders after it, address included.
    effect(() => {
      const user = this.user();
      untracked(() => {
        const project = this.project();
        const { prefix } = this.form.controls;
        if (project && !project.pipeline.deploy && prefix.pristine) {
          prefix.setValue(ownPrefix(user), { emitEvent: false });
          this.builtPrefix = prefix.value;
          this.short.setValue(!prefix.value, { emitEvent: false });
        }
      });
    });
  }

  /** A locked Project is deployed by admins only (ADR 0019). */
  readonly lockedForMe = computed(
    () => !!this.project()?.lock && !this.admin(),
  );

  /** Where the Deploy answers: `prefix/slug`, or `slug` without a prefix. */
  get address(): string {
    const { prefix, slug } = this.form.getRawValue();
    return [prefix, slug].filter(Boolean).join("/");
  }

  ngOnInit() {
    this.short.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((short) => this.shortAddress(short));
    // a non-admin's new slug is a new address: under their own prefix
    this.form.controls.slug.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        const { prefix } = this.form.controls;
        if (!this.admin() && prefix.value) {
          prefix.setValue(this.prefixForSlug(), { emitEvent: false });
        }
      });
    this.form.valueChanges
      .pipe(debounceTime(1000), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.save());
  }

  /** The field's message once it was edited and is invalid, else null. */
  errorOf(field: Field): string | null {
    if (field === "scope.maxConcurrent") {
      const scope = this.form.controls.scope;
      const touched = scope.controls.maxConcurrent.touched;
      return touched && scope.hasError("scopeLimit")
        ? this.messages[field]
        : null;
    }
    const control = this.form.get(field);
    return control.touched && control.invalid ? this.messages[field] : null;
  }

  /** The form as the Deploy config the Pipeline stores and the API takes. */
  config(): DeployConfig {
    const { prefix, slug, scope } = this.form.getRawValue();
    return new DeployConfig({
      ...(prefix ? { prefix } : {}),
      slug,
      ...(scope.id
        ? {
            scope: new RunScope({
              id: scope.id,
              activated: !!scope.activated,
              maxConcurrent: scope.maxConcurrent,
            }),
          }
        : {}),
    });
  }

  // the prefix the form was built with, which turning a short address off
  // brings back: a teammate's prefix stays the Project's address
  private builtPrefix = "";
  private builtSlug = "";

  build() {
    const {
      title,
      pipeline: { deploy },
    } = this.project();

    const slug =
      getLabel(title, Languages.en).toLowerCase().replace(/\s/g, "-") + "-v1";

    this.form.reset(
      {
        prefix: deploy ? (deploy.prefix ?? "") : ownPrefix(this.user()),
        slug: deploy ? deploy.slug : slug,
        scope: {
          id: deploy?.scope?.id ?? "",
          activated: !!deploy?.scope?.activated,
          maxConcurrent: deploy?.scope?.maxConcurrent ?? null,
        },
      },
      { emitEvent: false },
    );
    this.builtPrefix = this.form.controls.prefix.value;
    this.builtSlug = this.form.controls.slug.value;
    this.short.setValue(!this.builtPrefix, { emitEvent: false });
    // what is changed belongs to one deploy of one Project
    this.whatIsChanged.reset("");
  }

  /** Stores a valid config in the Pipeline; an invalid draft stays in the form. */
  save() {
    if (this.form.invalid) {
      return;
    }
    this.project().pipeline.deploy = this.config();
    this.projectManager.markDirty();
  }

  deploy() {
    this.submit("deploy", this.progress.deploying);
  }

  /** Saves the form as the Draft at its address, replacing the one there. */
  saveDraft() {
    this.submit("drafts", this.progress.drafting);
  }

  // A deploy and a Draft take the same body; either resets what is changed.
  private submit(path: "deploy" | "drafts", running: WritableSignal<boolean>) {
    if (this.form.invalid || this.whatIsChanged.invalid) {
      this.form.markAllAsTouched();
      this.whatIsChanged.markAsTouched();
      return;
    }

    running.set(true);

    // the backend freezes the stored Project: pending edits are saved first,
    // and a failed save sends nothing
    this.projectManager
      .flush()
      .pipe(
        concatMap((saved) => {
          if (!saved) {
            throw new Error(
              $localize`:@@message.deploy_unsaved:The project's last changes could not be saved: save them, then try again.`,
            );
          }
          return this.http.post(`projects/${this.project()._id}/${path}`, {
            ...toPlain(this.config()),
            whatIsChanged: this.whatIsChanged.value.trim(),
          });
        }),
        delay(UI_DELAY),
        finalize(() => running.set(false)),
      )
      .subscribe({
        next: () => {
          // the next deploy changes something else
          this.whatIsChanged.reset("");
          this.loaded.reload();
          this.loadedDrafts.reload();
        },
        error: (err) => this.error.set(err),
      });
  }

  /**
   * The backend rule (packages/deploy/drafts.ts): whoever may deploy the
   * Project publishes its Drafts, whatever their prefix; a locked one only
   * admins (ADR 0019, ADR 0022).
   */
  canPublish(): boolean {
    return !this.lockedForMe();
  }

  /** The routed test dialog of a Draft, relative to this page. */
  testLink(draft: DeployDraft): string[] {
    return ["~draft", ...(draft.prefix ? [draft.prefix] : []), draft.slug];
  }

  confirmPublish(draft: DeployDraft) {
    const address = escape(draftAddress(draft));
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: $localize`:@@message.confirm_publish_draft_label:Publish draft?`,
        size: "s",
        data: {
          content: $localize`:@@message.confirm_publish_draft:Deploy «${address}:address:» will answer with this draft, replacing what it answers now.`,
          yes: $localize`:@@action.publish:Publish`,
          no: $localize`:@@action.cancel:Cancel`,
          appearance: ["primary", "flat-grayscale"],
        } satisfies TuiConfirmData,
      })
      .pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef))
      .subscribe(() =>
        // names the version shown: a Draft saved again since is refused (409)
        this.changeDraft(
          draft,
          this.http.post(`${draftPath(draft)}/publish`, {
            draftedAt: new Date(draft.draftedAt).toISOString(),
          }),
        ),
      );
  }

  confirmDiscard(draft: DeployDraft) {
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_discard_draft_label:Discard draft?`,
      $localize`:@@message.confirm_discard_draft:The draft of «${escape(draftAddress(draft))}:address:» will be discarded; the deploy there keeps answering.`,
      $localize`:@@action.discard:Discard`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() =>
        this.changeDraft(draft, this.http.delete(draftPath(draft))),
      );
  }

  // Publishes or discards a Draft, then reloads both lists.
  private changeDraft({ _id }: DeployDraft, request: Observable<unknown>) {
    const { publishing } = this.progress;
    publishing.update((ids) => new Set(ids).add(_id));

    request
      .pipe(
        delay(UI_DELAY),
        finalize(() =>
          publishing.update((ids) => {
            const left = new Set(ids);
            left.delete(_id);
            return left;
          }),
        ),
      )
      .subscribe({
        next: () => {
          this.loaded.reload();
          this.loadedDrafts.reload();
        },
        // a Draft saved again or gone since: show what is there now
        error: (err) => {
          this.error.set(err);
          this.loadedDrafts.reload();
        },
      });
  }

  /**
   * Switches a non-admin between a short address (no prefix) and a prefixed
   * one: the prefix the form was built with when it had one, else the user's.
   */
  private shortAddress(short: boolean) {
    const { prefix } = this.form.controls;
    prefix.setValue(short ? "" : this.prefixForSlug());
    prefix.markAsDirty();
  }

  /**
   * The prefix a non-admin's prefixed address takes: the one the form was
   * built with while the slug is the Project's, as the Project holds that
   * address whoever's prefix it is; else the user's own, as a new address
   * may only be claimed under it (`checkAddress`, ADR 0022).
   */
  private prefixForSlug(): string {
    const { slug } = this.form.getRawValue();
    return this.builtPrefix && slug === this.builtSlug
      ? this.builtPrefix
      : ownPrefix(this.user());
  }

  confirmRemove(deploy: Deploy) {
    const address = [deploy.prefix, deploy.slug].filter(Boolean).join("/");
    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_delete_deploy_label:Delete deploy?`,
      $localize`:@@message.confirm_delete_deploy:Deploy «${escape(address)}:address:» will be deleted and its API will stop answering.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.remove(deploy));
  }

  private remove({ _id, prefix, slug }: Deploy) {
    const { removing } = this.progress;
    removing.update((ids) => new Set(ids).add(_id));

    // DELETE /api/deploys/:prefix/:slug or /api/deploys/:slug (no prefix).
    this.http
      .delete(["deploys", ...(prefix ? [prefix] : []), slug].join("/"))
      .pipe(
        delay(UI_DELAY),
        finalize(() =>
          removing.update((ids) => {
            const left = new Set(ids);
            left.delete(_id);
            return left;
          }),
        ),
      )
      .subscribe({
        next: () => this.loaded.reload(),
        error: (err) => this.error.set(err),
      });
  }
}
