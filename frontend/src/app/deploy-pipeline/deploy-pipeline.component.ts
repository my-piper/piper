import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  TemplateRef,
  untracked,
  input,
  viewChild,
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
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import {
  TuiDialogService,
  TuiButton,
  TuiDropdown,
  TuiInput,
  TuiError,
  TuiHint,
} from "@taiga-ui/core";
import escape from "lodash/escape";
import { TUI_CONFIRM, type TuiConfirmData } from "@taiga-ui/kit";
import {
  Observable,
  Subject,
  concatMap,
  debounceTime,
  delay,
  filter,
  finalize,
  map,
  takeUntil,
} from "rxjs";
import { DeployDraft, draftAddress, draftPath } from "src/models/deploy-draft";
import { DeployConfig } from "src/models/deploy-config";
import { unpassedTests } from "src/models/test-gate";
import { DisplayError } from "src/models/errors";
import { Project, accessOf, mayGoLive } from "src/models/project";
import { User } from "src/models/user";
import { HttpService } from "src/services/http.service";
import { MenuCountsChangedSignal } from "src/models/signals/menu-counts";
import { SignalsService } from "src/services/signals.service";
import { MeManager } from "src/services/me.service";
import { ProjectManager } from "src/services/project.manager";
import { UI_DELAY } from "src/consts/ui";
import { confirmDelete } from "src/utils/confirm-delete";
import { toInstance, toPlain } from "src/utils/models";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { RoutedDialogComponent } from "../routed-dialog/routed-dialog.component";
import { DraftChangesComponent } from "../draft-changes/draft-changes.component";
import { DeployVersionsComponent } from "../deploy-versions/deploy-versions.component";
import { ProjectScopeComponent } from "../project-scope/project-scope.component";
import { DraftTestsComponent } from "../draft-tests/draft-tests.component";
import { MaskitoDirective } from "@maskito/angular";
import { TuiSwitch, TuiButtonLoading, TuiTextarea } from "@taiga-ui/kit";
import { TuiTable } from "@taiga-ui/addon-table";
import { effectiveValue } from "src/utils/launch-values";
import { DatePipe } from "@angular/common";

// The patterns of the Deploy definition in backend/schemas/pipeline.json.
const PREFIX_PATTERN = /^[a-z0-9\-_.]{3,15}$/;
const SLUG_PATTERN = /^[a-z0-9\-_]{5,40}$/;
// The length of What is changed once trimmed (backend/models/deploy-request.ts).
const WHAT_IS_CHANGED_MIN = 10;
const WHAT_IS_CHANGED_MAX = 1000;

type Field = "prefix" | "slug";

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
 * Shows the Project's concurrency Scope, saved on its own (ADR 0034), above
 * the Pipeline's Deploy config (saved into the Project), which it deploys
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
    DeployVersionsComponent,
    ProjectScopeComponent,
    DraftTestsComponent,
    ReactiveFormsModule,
    MaskitoDirective,
    TuiSwitch,
    TuiButton,
    TuiButtonLoading,
    RouterLink,
    DatePipe,
    TuiDropdown,
    TuiInput,
    TuiError,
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
  private readonly signals = inject(SignalsService);
  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  private readonly messages: Record<Field, string> = {
    prefix: "3–15 characters: lowercase letters, digits, «-», «_» and «.».",
    slug: "5–40 characters: lowercase letters, digits, «-» and «_».",
  };

  readonly project = input.required<Project>();

  /** The versions of the Project's Deploys, listed again after a deploy. */
  private readonly versions = viewChild(DeployVersionsComponent);

  private readonly dialog = viewChild.required(RoutedDialogComponent);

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

  // one Test Case is enough to know: the Project's way live is then a
  // tested Draft (ADR 0040)
  private readonly firstCase = rxResource({
    params: () => this.project()?._id,
    stream: ({ params: id }) =>
      this.http
        .get(`projects/${id}/test-cases`, { limit: 1 })
        .pipe(map((cases) => (cases as object[]).length > 0)),
  });
  /**
   * Whether the Project has Test Cases: Deploy is then off, and a Draft is
   * published once they passed on it. A Draft that says so counts too, as a
   * failed read of the cases must not offer Deploy. The backend alone
   * enforces it.
   */
  readonly tested = computed(
    () =>
      (this.firstCase.hasValue() && this.firstCase.value()) ||
      this.drafts().some(({ tests }) => !!tests),
  );

  /** A Draft's test state when it keeps the Draft from being published. */
  readonly blocked = unpassedTests;

  readonly progress = {
    deploying: signal(false),
    drafting: signal(false),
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

  readonly admin = this.me.admin;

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

  /** Whether the user may prepare Drafts; viewers only read (ADR 0030). */
  readonly drafting = computed(() => accessOf(this.project()).draft);
  /** Whether the user may change the Scope the Deploys share (ADR 0034). */
  readonly deploys = computed(() => accessOf(this.project()).deploy);
  /** Whether the user may launch the Project, so test its drafts. */
  readonly launches = computed(() => accessOf(this.project()).launch);

  /**
   * The required inputs that have a default or a canvas value, which a Deploy
   * frozen now doesn't fill them with (ADR 0037).
   */
  readonly callerInputs = computed(() => {
    // the canvas changes the Project in place
    this.projectManager.edits();
    const { pipeline, launchRequest } = this.project();
    return [...(pipeline.inputs ?? [])]
      .filter(
        ([id, input]) =>
          input.required &&
          effectiveValue(launchRequest?.inputs?.get(id), input.default) !==
            undefined,
      )
      .map(([id]) => id);
  });

  /** A locked Project is deployed by admins only (ADR 0019). */
  readonly lockedForMe = computed(() => accessOf(this.project()).locked);

  /** Nothing of an Archived Project goes live until unarchived (ADR 0042). */
  readonly archived = computed(() => {
    // archived and unarchived in place, on the Project this tab holds
    this.projectManager.edits();
    return !!this.project()?.archive;
  });

  /** Whether the user may deploy the Project or publish its Drafts now. */
  readonly goesLive = computed(() => {
    this.projectManager.edits();
    return mayGoLive(this.project());
  });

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
    const control = this.form.get(field);
    return control.touched && control.invalid ? this.messages[field] : null;
  }

  /** The form as the Deploy config the Pipeline stores and the API takes. */
  config(): DeployConfig {
    const { prefix, slug } = this.form.getRawValue();
    return new DeployConfig({
      ...(prefix ? { prefix } : {}),
      slug,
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

    const slug = title.toLowerCase().replace(/\s/g, "-") + "-v1";

    this.form.reset(
      {
        prefix: deploy ? (deploy.prefix ?? "") : ownPrefix(this.user()),
        slug: deploy ? deploy.slug : slug,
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
    // without its button, the form could still be submitted by Enter
    if (!this.goesLive() || this.tested()) {
      return;
    }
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
              "The project's last changes could not be saved: save them, then try again.",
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
          this.versions()?.reload();
          this.loadedDrafts.reload();
          this.signals.emit(new MenuCountsChangedSignal());
        },
        error: (err: DisplayError) => this.error.set(err),
      });
  }

  /** The Tests tab, relative to this page; `testParams` selects the Draft. */
  readonly testsLink = ["..", "tests"];

  /** Selects a Draft as the target of the Tests tab's runs. */
  testParams(draft: DeployDraft): { draft: string } {
    return { draft: draft._id };
  }

  /** The routed dialog of what a Draft changes, relative to this page. */
  changesLink(draft: DeployDraft): string[] {
    return ["~changes", ...(draft.prefix ? [draft.prefix] : []), draft.slug];
  }

  /** Publishes the Draft whose changes the routed dialog shows, if asked to. */
  routed(content: unknown) {
    if (content instanceof DraftChangesComponent) {
      content.publish.subscribe((draft) => {
        // closed first: the confirmation never opens on top of the dialog
        this.dialog().close();
        this.confirmPublish(draft);
      });
    }
  }

  private readonly publishQuestion =
    viewChild.required<TemplateRef<unknown>>("publishQuestion");
  /** The Draft whose publishing is being confirmed. */
  readonly confirming = signal<DeployDraft | null>(null);
  /** Closes the confirmation, when the changes open instead. */
  private readonly leaveConfirm = new Subject<void>();

  readonly addressOf = draftAddress;

  /**
   * Opens the changes instead of the confirmation. Not a `routerLink`: in the
   * confirmation's popup it would resolve against the root route.
   */
  showChanges(draft: DeployDraft) {
    this.leaveConfirm.next();
    this.router.navigate(this.changesLink(draft), { relativeTo: this.route });
  }

  /**
   * The backend rule (packages/deploy/drafts.ts): whoever may deploy the
   * Project publishes its Drafts, whatever their prefix; a locked one only
   * admins, and others don't see the button (ADR 0019, ADR 0022, ADR 0039).
   * On a Project with Test Cases the Draft's tests must have passed; an
   * admin may publish it anyway, after a confirmation that says what did
   * not pass (ADR 0040).
   */
  confirmPublish(draft: DeployDraft) {
    // tests that did not pass: only an admin publishes, as an override
    const override = !!this.blocked(draft);
    if (override && !this.admin()) {
      return;
    }
    this.confirming.set(draft);
    this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: override ? "Publish without passed tests?" : "Publish draft?",
        size: "s",
        data: {
          content: this.publishQuestion(),
          yes: override ? "Publish anyway" : "Publish",
          no: "Cancel",
          appearance: ["primary", "flat-grayscale"],
        } satisfies TuiConfirmData,
      })
      .pipe(
        takeUntil(this.leaveConfirm),
        filter(Boolean),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() =>
        // names the version shown: a Draft saved again since is refused (409)
        this.changeDraft(
          draft,
          this.http.post(`${draftPath(draft)}/publish`, {
            draftedAt: new Date(draft.draftedAt).toISOString(),
            ...(override && { override: true }),
          }),
        ),
      );
  }

  confirmDiscard(draft: DeployDraft) {
    confirmDelete(
      this.dialogs,
      "Discard draft?",
      `The draft of «${escape(draftAddress(draft))}» will be discarded; the deploy there keeps answering.`,
      "Discard",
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
          this.versions()?.reload();
          this.loadedDrafts.reload();
          this.signals.emit(new MenuCountsChangedSignal());
        },
        // a Draft saved again or gone since: show what is there now
        error: (err) => {
          this.error.set(err);
          this.loadedDrafts.reload();
          this.signals.emit(new MenuCountsChangedSignal());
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
}
