import { DatePipe } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from "@angular/core";
import { takeUntilDestroyed, toSignal } from "@angular/core/rxjs-interop";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";
import {
  TuiButton,
  TuiDialogService,
  TuiError,
  TuiLabel,
  TuiLoader,
  TuiNumberFormat,
  TuiTextfield,
} from "@taiga-ui/core";
import {
  TUI_CONFIRM,
  TuiButtonLoading,
  TuiInputNumber,
  type TuiConfirmData,
} from "@taiga-ui/kit";
import { delay, filter, finalize, map, of, switchMap } from "rxjs";
import { ErrorDialogComponent } from "src/app/error-dialog/error-dialog.component";
import { UI_DELAY } from "src/consts/ui";
import { DisplayError } from "src/models/errors";
import {
  LAUNCH_KEEP_DAYS_MAX,
  LAUNCH_KEEP_DAYS_MIN,
  LaunchSettingsUpdate,
  LaunchSettingsView,
  SETTINGS_CHANGED_BY_ENV,
} from "src/models/settings";
import { User } from "src/models/user";
import { SettingsService } from "src/services/settings.service";

/** "1 ended Launch", "3 ended Launches". */
function launches(count: number): string {
  return count === 1
    ? $localize`:@@label.one_ended_launch:1 ended Launch`
    : $localize`:@@label.n_ended_launches:${count}:count: ended Launches`;
}

/**
 * The Launches section of the admin Settings page (ADR 0024): how many days
 * Launches are kept, with their live state and detail rows. Lowering it
 * confirms how many ended Launches the next cleanup deletes.
 */
@Component({
  selector: "app-launch-settings",
  templateUrl: "./launch-settings.component.html",
  styleUrls: ["./launch-settings.component.scss"],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    ErrorDialogComponent,
    TuiButton,
    TuiButtonLoading,
    TuiError,
    TuiInputNumber,
    TuiLabel,
    TuiLoader,
    TuiNumberFormat,
    TuiTextfield,
  ],
})
export class LaunchSettingsComponent implements OnInit {
  private readonly settingsService = inject(SettingsService);
  private readonly dialogs = inject(TuiDialogService);
  private readonly destroyRef = inject(DestroyRef);

  readonly min = LAUNCH_KEEP_DAYS_MIN;
  readonly max = LAUNCH_KEEP_DAYS_MAX;

  readonly keepDays = new FormControl<number | null>(null, [
    Validators.required,
    Validators.min(LAUNCH_KEEP_DAYS_MIN),
    Validators.max(LAUNCH_KEEP_DAYS_MAX),
  ]);
  readonly form = new FormGroup({ keepDays: this.keepDays });

  /** The settings as stored. */
  readonly settings = signal<LaunchSettingsView | null>(null);
  readonly progress = signal({ loading: false, saving: false });
  readonly error = signal<DisplayError | null>(null);

  // the control's value changes, which OnPush can't see
  private readonly keepDaysEvents = toSignal(this.keepDays.events);
  /** Why the days can't be saved, else null. */
  readonly keepDaysError = computed(() => {
    this.keepDaysEvents();
    return this.keepDays.invalid && this.keepDays.dirty
      ? $localize`:@@message.launch_keep_days_range:Keep Launches for ${LAUNCH_KEEP_DAYS_MIN}:min: to ${LAUNCH_KEEP_DAYS_MAX}:max: days.`
      : null;
  });

  ngOnInit() {
    this.progress.update((p) => ({ ...p, loading: true }));
    this.settingsService
      .getLaunches()
      .pipe(
        finalize(() => this.progress.update((p) => ({ ...p, loading: false }))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (settings) => this.build(settings),
        error: (err: DisplayError) => this.error.set(err),
      });
  }

  private build(settings: LaunchSettingsView) {
    this.settings.set(settings);
    this.keepDays.reset(settings.keepDays);
  }

  /** Who changed the settings last: an admin or the env seed. */
  changedBy(updatedBy: User | undefined): string {
    return updatedBy?._id === SETTINGS_CHANGED_BY_ENV
      ? $localize`:@@label.settings_changed_by_env:the environment variables`
      : updatedBy?.name ||
          $localize`:@@label.settings_changed_by_deleted:a deleted user`;
  }

  save() {
    const keepDays = this.keepDays.value;
    const current = this.settings();
    if (this.keepDays.invalid || keepDays === null || !current) {
      this.keepDays.markAsDirty();
      return;
    }

    this.progress.update((p) => ({ ...p, saving: true }));
    // only a lower value deletes anything: ask how much first
    const confirmed =
      keepDays < current.keepDays
        ? this.settingsService
            .getLaunches(keepDays)
            .pipe(
              switchMap(({ deletable }) => this.confirm(keepDays, deletable)),
            )
        : of(true);
    confirmed
      .pipe(
        filter((yes) => {
          if (!yes) {
            this.progress.update((p) => ({ ...p, saving: false }));
          }
          return yes;
        }),
        switchMap(() =>
          this.settingsService.updateLaunches(
            new LaunchSettingsUpdate({ keepDays }),
          ),
        ),
        delay(UI_DELAY),
        finalize(() => this.progress.update((p) => ({ ...p, saving: false }))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (settings) => this.build(settings),
        error: (err: DisplayError) => this.error.set(err),
      });
  }

  private confirm(keepDays: number, deletable: number) {
    return this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: $localize`:@@label.confirm_launch_settings:Keep Launches for fewer days?`,
        size: "s",
        data: {
          content: [
            $localize`:@@message.launch_keep_days_deletes:${launches(deletable)}:launches: older than ${keepDays}:days: days will be deleted within 5 minutes, with their artefacts, logs and errors.`,
            $localize`:@@message.launch_keep_days_redis:Live state of running Launches is freed gradually, as each one is written next or expires.`,
          ]
            .map((line) => `<p>${line}</p>`)
            .join(""),
          yes: $localize`:@@action.save:Save`,
          no: $localize`:@@action.cancel:Cancel`,
          appearance: ["primary-destructive", "flat-grayscale"],
        } satisfies TuiConfirmData,
      })
      .pipe(map(Boolean));
  }
}
