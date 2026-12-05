import {
  Component,
  DestroyRef,
  inject,
  OnInit,
  output,
  signal,
  computed,
  input,
} from "@angular/core";
import { routeStream, routeObject } from "src/app/utils/route";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import {
  AbstractControl,
  FormBuilder,
  ValidationErrors,
  ValidatorFn,
  Validators,
  ReactiveFormsModule,
} from "@angular/forms";
import { ActivatedRoute, Router } from "@angular/router";
import {
  tuiValidationErrorsProvider,
  TuiButton,
  TuiNumberFormat,
  TuiNotification,
  TuiDropdown,
  TuiInput,
  TuiError,
} from "@taiga-ui/core";
import { plainToInstance } from "class-transformer";
import { delay, finalize, map } from "rxjs";
import { AppError } from "src/models/errors";
import { NodePackage } from "src/models/node-package";
import SCHEMAS from "src/schemas/compiled.json";
import { HttpService } from "src/services/http.service";
import { UI_DELAY } from "src/consts/ui";
import { MaskitoDirective } from "@maskito/angular";
import {
  TuiSwitch,
  TuiButtonLoading,
  TuiInputNumber,
  TuiTextarea,
} from "@taiga-ui/kit";

const ID_PATTERN = SCHEMAS.nodePackage.properties._id.pattern;
const URL_PATTERN = /^https?:\/\/\S+$/;

/** A package ID derived from its title: `Text tools` → `text_tools`. */
export function packageId(title: string): string {
  return (title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

/** Refuses a version that isn't greater than the published one. */
function greaterThan(current: () => number | null): ValidatorFn {
  return ({ value }: AbstractControl): ValidationErrors | null => {
    const published = current();
    return published != null && value != null && value <= published
      ? { versionNotGreater: { current: published } }
      : null;
  };
}

@Component({
  selector: "app-edit-package",
  templateUrl: "./edit-package.component.html",
  styleUrls: ["./edit-package.component.scss"],
  providers: [
    tuiValidationErrorsProvider({
      pattern: $localize`:@@message.package_id_format:Use 3 to 40 lowercase letters, digits or underscores.`,
      url: $localize`:@@message.invalid_url:Enter a link starting with http:// or https://.`,
      versionNotGreater: ({ current }: { current: number }) =>
        $localize`:@@message.version_not_greater:Set a version above ${current}:version:.`,
    }),
  ],
  imports: [
    TuiButton,
    ReactiveFormsModule,
    MaskitoDirective,
    TuiNumberFormat,
    TuiSwitch,
    TuiButtonLoading,
    TuiNotification,
    TuiDropdown,
    TuiInput,
    TuiError,
    TuiInputNumber,
    TuiTextarea,
  ],
})
export class EditPackageComponent implements OnInit {
  // route params and resolved data (#712)
  protected readonly routedNodePackage = input<
    NodePackage | undefined,
    unknown
  >(undefined, {
    alias: "nodePackage",
    transform: routeObject<NodePackage>,
  });
  /** The routed data as a stream, like `ActivatedRoute.data`. */
  private readonly routeData = routeStream(
    computed(() => ({ nodePackage: this.routedNodePackage() })),
  );

  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly http = inject(HttpService);
  private readonly destroyRef = inject(DestroyRef);

  readonly saving = signal(false);
  readonly error = signal<AppError | null>(null);

  /** The published package being edited; `null` for a new one. */
  readonly nodePackage = signal<NodePackage | null>(null);

  readonly added = output<NodePackage>();

  readonly saved = output<NodePackage>();

  form = this.fb.group({
    title: this.fb.control<string>(null, Validators.required),
    _id: this.fb.control<string>(null, [
      Validators.required,
      Validators.pattern(ID_PATTERN),
    ]),
    version: this.fb.control<number>(1, [
      Validators.required,
      greaterThan(() => this.nodePackage()?.version ?? null),
    ]),
    author: this.fb.control<string>(null),
    url: this.fb.control<string>(null, (control) =>
      control.value && !URL_PATTERN.test(control.value) ? { url: true } : null,
    ),
    description: this.fb.control<string>(null, Validators.required),
    readme: this.fb.control<string>(null),
    public: this.fb.control<boolean>(false),
  });

  ngOnInit() {
    // a new package takes its ID from the title until the ID is edited
    this.form.controls.title.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((title) => {
        const id = this.form.controls._id;
        if (!this.nodePackage() && !id.dirty) {
          id.setValue(packageId(title));
        }
      });

    this.routeData
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ nodePackage }) => {
        this.nodePackage.set(nodePackage ?? null);
        this.build();
      });
  }

  cancel() {
    this.router.navigate([".."], { relativeTo: this.route });
  }

  private build() {
    const id = this.form.controls._id;
    const nodePackage = this.nodePackage();
    if (nodePackage) {
      const { _id, title, version, author, url, description, readme } =
        nodePackage;
      this.form.reset({
        _id,
        title,
        version: (version ?? 0) + 1,
        author,
        url,
        description,
        readme,
        public: !!nodePackage.public,
      });
      id.disable();
    } else {
      id.enable();
    }
    this.form.controls.version.updateValueAndValidity();
  }

  save() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.saving.set(true);

    const { _id, title, version, author, url, description, readme } =
      this.form.getRawValue();
    const plain = {
      _id,
      title,
      version,
      description,
      // the schema has no empty values: leave unset fields out
      ...(author ? { author } : {}),
      ...(url ? { url } : {}),
      ...(readme ? { readme } : {}),
      public: this.form.controls.public.value,
    };
    this.http
      .post(
        this.nodePackage()
          ? `node-packages/${this.nodePackage()._id}`
          : "node-packages",
        plain,
      )
      .pipe(
        delay(UI_DELAY),
        finalize(() => this.saving.set(false)),
        map((json) => plainToInstance(NodePackage, json as object)),
      )
      .subscribe({
        next: (nodePackage) => {
          if (this.nodePackage()) {
            this.saved.emit(nodePackage);
          } else {
            this.added.emit(nodePackage);
          }
        },
        error: (err) => this.error.set(err),
      });
  }
}
