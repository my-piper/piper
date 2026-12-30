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
  KEEP_TEST_RUNS_MAX,
  KEEP_TEST_RUNS_MIN,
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
  return count === 1 ? "1 ended Launch" : `${count} ended Launches`;
}

/** "1 test run", "3 test runs". */
function testRuns(count: number): string {
  return count === 1 ? "1 test run" : `${count} test runs`;
}

/**
 * The Launches section of the admin Settings page (ADR 0024): how many days
 * Launches are kept, with their live state and detail rows, and how many
 * Test Runs each target keeps (ADR 0040). Lowering either confirms how many
 * ended Launches the next cleanup deletes, and how many Test Runs go at once.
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
  readonly minRuns = KEEP_TEST_RUNS_MIN;
  readonly maxRuns = KEEP_TEST_RUNS_MAX;
  readonly keepTestRuns = new FormControl<number | null>(null, [
    Validators.required,
    Validators.min(KEEP_TEST_RUNS_MIN),
    Validators.max(KEEP_TEST_RUNS_MAX),
  ]);
  readonly form = new FormGroup({
    keepDays: this.keepDays,
    keepTestRuns: this.keepTestRuns,
  });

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
      ? `Keep Launches for ${LAUNCH_KEEP_DAYS_MIN} to ${LAUNCH_KEEP_DAYS_MAX} days.`
      : null;
  });

  private readonly keepTestRunsEvents = toSignal(this.keepTestRuns.events);
  /** Why the count can't be saved, else null. */
  readonly keepTestRunsError = computed(() => {
    this.keepTestRunsEvents();
    return this.keepTestRuns.invalid && this.keepTestRuns.dirty
      ? `Keep ${KEEP_TEST_RUNS_MIN} to ${KEEP_TEST_RUNS_MAX} test runs.`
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
    this.keepTestRuns.reset(settings.keepTestRuns);
  }

  /** Who changed the settings last: an admin or the env seed. */
  changedBy(updatedBy: User | undefined): string {
    return updatedBy?._id === SETTINGS_CHANGED_BY_ENV
      ? "the environment variables"
      : updatedBy?.name || "a deleted user";
  }

  save() {
    const keepDays = this.keepDays.value;
    const keepTestRuns = this.keepTestRuns.value;
    const current = this.settings();
    if (
      this.form.invalid ||
      keepDays === null ||
      keepTestRuns === null ||
      !current
    ) {
      this.keepDays.markAsDirty();
      this.keepTestRuns.markAsDirty();
      return;
    }

    this.progress.update((p) => ({ ...p, saving: true }));
    // only a lower value deletes anything: ask how much first. The count
    // is compared with the stored one as it is now, not as this page loaded
    // it: another admin may have raised it since
    const fewerDays = keepDays < current.keepDays;
    const runsChanged = keepTestRuns !== current.keepTestRuns;
    const confirmed =
      fewerDays || runsChanged
        ? this.settingsService.getLaunches({ keepDays, keepTestRuns }).pipe(
            switchMap((stored) => {
              const lines = [
                ...(fewerDays
                  ? this.fewerDays(keepDays, stored.deletable)
                  : []),
                ...(keepTestRuns < stored.keepTestRuns
                  ? this.fewerRuns(keepTestRuns, stored.deletableTestRuns)
                  : []),
              ];
              return lines.length > 0 ? this.confirm(lines) : of(true);
            }),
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
            // an unchanged count is left out, so the stored one stays: a
            // page opened before another admin raised it deletes nothing
            new LaunchSettingsUpdate({
              keepDays,
              ...(keepTestRuns !== current.keepTestRuns && { keepTestRuns }),
            }),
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

  /** What fewer days delete, for the confirmation. */
  private fewerDays(keepDays: number, deletable: number): string[] {
    return [
      `${launches(deletable)} older than ${keepDays} days will be deleted within 5 minutes, with their artefacts, logs and errors.`,
      "Live state of running Launches is freed gradually, as each one is written next or expires.",
    ];
  }

  /** What fewer Test Runs per target delete, for the confirmation. */
  private fewerRuns(keepTestRuns: number, deletable: number): string[] {
    return [
      `${testRuns(deletable)} beyond the last ${keepTestRuns} of a canvas or a draft will be deleted now, with their results.`,
    ];
  }

  private confirm(lines: string[]) {
    return this.dialogs
      .open<boolean>(TUI_CONFIRM, {
        label: "Keep less?",
        size: "s",
        data: {
          content: lines.map((line) => `<p>${line}</p>`).join(""),
          yes: "Save",
          no: "Cancel",
          appearance: ["primary-destructive", "flat-grayscale"],
        } satisfies TuiConfirmData,
      })
      .pipe(map(Boolean));
  }
}
