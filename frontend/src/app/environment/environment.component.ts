import {
  Component,
  ChangeDetectionStrategy,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import { FormBuilder, ReactiveFormsModule } from "@angular/forms";
import { ActivatedRoute } from "@angular/router";
import {
  TuiDialogService,
  TuiButton,
  TuiDropdown,
  TuiInput,
} from "@taiga-ui/core";
import { plainToInstance } from "class-transformer";
import escape from "lodash/escape";
import {
  concat,
  delay,
  finalize,
  last,
  map,
  Observable,
  of,
  switchMap,
  tap,
} from "rxjs";
import { Environment } from "src/models/environment";
import { UserRole } from "src/models/user";
import { MeManager } from "src/services/me.service";
import { AppError } from "src/models/errors";
import { HttpService } from "src/services/http.service";
import { Primitive } from "src/types/primitive";
import { UI_DELAY } from "src/consts/ui";
import {
  parseValue,
  storedPlaceholder,
  uniqueNames,
  VARIABLE_TYPE_LABELS,
  VARIABLE_TYPES,
  VariableGroup,
  variableGroup,
  VariableType,
  variableType,
  visibleNames,
} from "src/utils/environment";
import { toPlain } from "src/utils/models";
import { confirmDelete } from "src/utils/confirm-delete";
import { ErrorDialogComponent } from "../error-dialog/error-dialog.component";
import { TuiTable } from "@taiga-ui/addon-table";
import {
  TuiChevron,
  TuiSwitch,
  TuiButtonLoading,
  TuiSelect,
} from "@taiga-ui/kit";

/** A Global Variable row: the name its value is stored under, once saved. */
interface GlobalVariableMeta {
  storedName?: string;
}

/**
 * The Global Environment: a free list of Variables shared by every Project.
 * Everyone signed in sees it; only admins add, rename and remove rows.
 */
@Component({
  selector: "app-environment",
  templateUrl: "./environment.component.html",
  styleUrls: ["./environment.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ErrorDialogComponent,
    ReactiveFormsModule,
    TuiChevron,
    TuiSwitch,
    TuiButton,
    TuiButtonLoading,
    TuiTable,
    TuiDropdown,
    TuiInput,
    TuiSelect,
  ],
})
export class EnvironmentComponent {
  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpService);

  // the form changes outside signals (a row dropped or rebuilt after a
  // request): each such change ends by setting one of these, which renders it
  readonly progress = {
    saving: signal(false),
    // stored names being removed
    removing: signal(new Set<string>()),
  };
  readonly error = signal<AppError | null>(null);

  private readonly user = inject(MeManager).current;
  /** Only admins can change the Global Environment; others only read it. */
  readonly admin = computed(
    () => !!this.user()?.roles?.includes(UserRole.admin),
  );
  private readonly environment = toSignal(
    inject(ActivatedRoute).data.pipe(
      map(({ environment }) => environment as Environment | null),
    ),
    { requireSync: true },
  );

  variables = this.fb.array<VariableGroup<GlobalVariableMeta>>([], {
    validators: uniqueNames,
  });

  form = this.fb.group({ variables: this.variables });

  types = VARIABLE_TYPES;
  typeLabel = (type: VariableType) => VARIABLE_TYPE_LABELS[type];

  private texts = {
    stored: $localize`:@@label.stored:Stored`,
  };

  constructor() {
    // the form is not a signal: it takes each routed Environment, and locks
    // for a user who isn't an admin
    effect(() => {
      const environment = this.environment();
      untracked(() => this.build(environment));
    });
    effect(() => {
      this.admin();
      untracked(() => this.lock());
    });
  }

  /** A user who isn't an admin can't change any input. */
  private lock() {
    if (this.admin()) {
      this.form.enable({ emitEvent: false });
    } else {
      this.form.disable({ emitEvent: false });
    }
  }

  /** What a read-only value cell shows: a secret only as stored. */
  shown(variable: VariableGroup<GlobalVariableMeta>) {
    const { value, meta } = variable.getRawValue();
    return meta.storedSecret ? this.texts.stored : value;
  }

  private build(environment: Environment | null) {
    this.variables.clear();
    const visible = new Set(environment?.visible ?? []);
    for (const [key, value] of environment?.variables || []) {
      this.variables.push(
        variableGroup<GlobalVariableMeta>(this.fb, {
          key,
          type: variableType(typeof value),
          value,
          secret: !visible.has(key),
          meta: { stored: true, storedName: key },
        }),
      );
    }
    this.lock();
  }

  add() {
    this.variables.push(variableGroup<GlobalVariableMeta>(this.fb));
  }

  placeholder = storedPlaceholder;

  /** The name the row is busy under while it is being removed. */
  busy(variable: VariableGroup<GlobalVariableMeta>) {
    const { meta, key } = variable.getRawValue();
    return this.progress.removing().has(meta.storedName ?? key ?? "");
  }

  remove(index: number) {
    const { meta } = this.variables.at(index).getRawValue();
    // an unsaved rename doesn't move the stored value
    const key = meta.storedName;
    if (!key) {
      this.variables.removeAt(index);
      return;
    }

    confirmDelete(
      this.dialogs,
      $localize`:@@message.confirm_delete:Delete?`,
      $localize`:@@message.confirm_delete_variable:Delete variable «${escape(key)}:name:»? Nodes that read it will no longer receive it.`,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.delete(key));
  }

  /** Deletes a stored variable, then drops its row wherever it moved. */
  private delete(key: string) {
    const { removing } = this.progress;
    removing.update((keys) => new Set(keys).add(key));
    this.http
      .delete(`environment/${encodeURIComponent(key)}`)
      .pipe(
        delay(UI_DELAY),
        finalize(() =>
          removing.update((keys) => {
            const left = new Set(keys);
            left.delete(key);
            return left;
          }),
        ),
      )
      .subscribe({
        next: () => {
          const current = this.variables.controls.findIndex(
            (control) => control.getRawValue().meta.storedName === key,
          );
          if (current >= 0) {
            this.variables.removeAt(current);
          }
        },
        error: (err) => this.error.set(err),
      });
  }

  /** Once it lands, the row's value is stored under the new name. */
  private rename(index: number, from: string, to: string) {
    return this.http
      .post(`environment/${encodeURIComponent(from)}/rename`, { name: to })
      .pipe(
        tap(() => {
          const { meta } = this.variables.at(index).controls;
          meta.setValue({ ...meta.value, storedName: to });
        }),
      );
  }

  save() {
    const rows = this.variables.getRawValue();
    const environment = new Environment({
      variables: new Map<string, Primitive>(),
      visible: visibleNames(rows),
    });
    const renames: Observable<unknown>[] = [];
    for (const [i, { key, type, value, meta }] of rows.entries()) {
      if (meta.storedName && meta.storedName !== key) {
        renames.push(this.rename(i, meta.storedName, key));
      }
      // empty keeps the stored value, whatever the type
      if (value === "") {
        continue;
      }
      environment.variables.set(key, parseValue(type, value));
    }

    this.progress.saving.set(true);
    // renames run one by one before the values land under the new names
    concat(...renames, of(null))
      .pipe(
        last(),
        switchMap(() => this.http.put("environment", toPlain(environment))),
        delay(UI_DELAY),
        switchMap(() => this.http.get("environment")),
        map((plain) => plainToInstance(Environment, plain as object)),
        finalize(() => this.progress.saving.set(false)),
      )
      .subscribe({
        next: (environment) => this.build(environment),
        error: (err) => this.error.set(err),
      });
  }
}
